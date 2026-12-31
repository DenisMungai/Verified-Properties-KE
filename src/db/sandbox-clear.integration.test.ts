import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DbExecutor } from "@/db/executor";
import {
  appendOnlyTriggersEnabled,
  applySandboxClear,
  archiveSchemaFor,
  CLEARED_TABLES,
  findSandboxRows,
  parseExpectedCounts,
  SandboxClearRefused,
  type ClearedTable,
  type TableCounts,
} from "@/db/sandbox-clear";
import * as schema from "@/db/schema";

/**
 * The go-live sandbox clear (`prompts/go-live-clear-sandbox-billing.md`) against a migrated
 * database. Needs TEST_DATABASE_URL; skipped otherwise. Each test runs in a transaction that is
 * rolled back, archive schema and trigger changes included. The cut-off is in 2001 and the
 * sandbox fixtures are dated 2000, so the sweep never reaches rows other tests left behind.
 */
const url = process.env.TEST_DATABASE_URL;
const CUTOFF = new Date("2001-01-01T00:00:00Z");
const OLD = "2000-06-01T00:00:00Z";
const ARCHIVE = "sandbox_archive_20990101";

describe.skipIf(!url)("sandbox billing clear", { timeout: 60_000 }, () => {
  const client = new Client({ connectionString: url });
  const db = drizzle({ client, schema }) as unknown as DbExecutor;
  let fx: Fixtures;

  beforeAll(async () => {
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  beforeEach(async () => {
    await client.query("BEGIN");
    fx = await insertFixtures();
  });
  afterEach(async () => {
    await client.query("ROLLBACK");
  });

  async function insertRow(table: string, row: Record<string, unknown>): Promise<string> {
    const columns = Object.keys(row);
    const placeholders = columns.map((_, i) => `$${i + 1}`).join(", ");
    const result = await client.query<{ id: string }>(
      `insert into ${table} (${columns.join(", ")}) values (${placeholders}) returning id`,
      Object.values(row),
    );
    return result.rows[0].id;
  }

  async function insertUser(id: string, agencyId: string | null = null): Promise<string> {
    await client.query(`insert into users (id, name, email) values ($1, $1, $1 || '@example.test')`, [id]);
    await client.query(`insert into lister_profiles (user_id, display_name, agency_id) values ($1, $1, $2)`, [id, agencyId]);
    return id;
  }

  async function insertListing(ownerUserId: string, agencyId: string | null = null): Promise<string> {
    return insertRow("properties", {
      slug: `t-clear-${Math.random().toString(36).slice(2)}`,
      owner_user_id: ownerUserId,
      agency_id: agencyId,
      title: "Test listing",
      description: "Test listing",
      listing_type: "sale",
      category: "house",
      price_kes: 1_000_000,
      county: "Nairobi",
      town: "Kilimani",
      status: "published",
    });
  }

  /** A paid subscription and its paid invoice, both created at `at`. */
  async function insertPaidPlan(owner: { userId?: string; agencyId?: string }, planId: string, at: string) {
    const subscriptionId = await insertRow("subscriptions", {
      owner_user_id: owner.userId ?? null,
      owner_agency_id: owner.agencyId ?? null,
      kind: "listing",
      plan_id: planId,
      status: "active",
      current_period_start: at,
      current_period_end: "2099-01-01T00:00:00Z",
      grace_ends_at: "2099-01-04T00:00:00Z",
      created_at: at,
    });
    const invoiceId = await insertRow("invoices", {
      subscription_id: subscriptionId,
      plan_id: planId,
      amount_kes: 1,
      status: "paid",
      paid_at: at,
      period_start: at,
      period_end: "2099-01-01T00:00:00Z",
      created_at: at,
    });
    return { subscriptionId, invoiceId };
  }

  interface Fixtures {
    adminId: string;
    target: Record<ClearedTable, string[]>;
    kept: Record<ClearedTable, string[]>;
    targetInvoiceId: string;
    targetSubscriptionId: string;
    pausedListingIds: string[];
  }

  async function insertFixtures(): Promise<Fixtures> {
    const target = Object.fromEntries(CLEARED_TABLES.map((t) => [t, [] as string[]])) as Record<ClearedTable, string[]>;
    const kept = Object.fromEntries(CLEARED_TABLES.map((t) => [t, [] as string[]])) as Record<ClearedTable, string[]>;
    const planId = await insertRow("plans", { code: "t_clear_listing", name: "t", kind: "listing", price_kes: 1, listing_limit: 3 });
    const agencyPlanId = await insertRow("plans", {
      code: "t_clear_agency",
      name: "t",
      kind: "listing",
      price_kes: 3,
      listing_limit: 100,
      is_agency_plan: true,
    });

    const adminId = await insertUser("u_clear_admin");
    await client.query(`insert into user_roles (user_id, role) values ($1, 'platform_admin')`, [adminId]);

    // A Daraja sandbox payment, its callbacks and a reminder sent after the cut-off.
    const lister = await insertUser("u_clear_lister");
    const listerPlan = await insertPaidPlan({ userId: lister }, planId, OLD);
    target.subscriptions.push(listerPlan.subscriptionId);
    target.invoices.push(listerPlan.invoiceId);
    const stk = await insertRow("payments", {
      invoice_id: listerPlan.invoiceId,
      method: "stk_push",
      checkout_request_id: "ws_CO_clear_test",
      mpesa_receipt: "TCLEAR0001",
      amount_kes: 1,
      paid_amount_kes: 1,
      status: "confirmed",
      confirmed_at: OLD,
      created_at: OLD,
    });
    target.payments.push(stk);
    for (const eventType of ["stk_push", "stk_callback", "status_change"]) {
      target.payment_events.push(
        await insertRow("payment_events", { payment_id: stk, invoice_id: listerPlan.invoiceId, event_type: eventType, payload: "{}", created_at: OLD }),
      );
    }
    target.billing_reminders.push(
      await insertRow("billing_reminders", { subscription_id: listerPlan.subscriptionId, period_end: "2099-01-01T00:00:00Z", reminder: "5d", channel: "email" }),
    );
    // A grace-expiry style event after the cut-off that names the sandbox subscription only in its payload.
    target.payment_events.push(
      await insertRow("payment_events", {
        event_type: "status_change",
        payload: JSON.stringify({ entity: "subscription", subscriptionId: listerPlan.subscriptionId }),
      }),
    );
    const listerListing = await insertListing(lister);

    // An unmatched sandbox callback and an old reconciliation report.
    target.payment_events.push(await insertRow("payment_events", { event_type: "stk_callback", payload: "{}", created_at: OLD }));
    target.payment_events.push(await insertRow("payment_events", { event_type: "reconciliation", payload: "{}", created_at: OLD }));

    // The owner's agency, activated by an admin-recorded test payment.
    const agencyId = await insertRow("agencies", { name: "t-clear-agency", slug: "t-clear-agency" });
    const member = await insertUser("u_clear_member", agencyId);
    const agencyPlan = await insertPaidPlan({ agencyId }, agencyPlanId, OLD);
    target.subscriptions.push(agencyPlan.subscriptionId);
    target.invoices.push(agencyPlan.invoiceId);
    const manual = await insertRow("payments", {
      invoice_id: agencyPlan.invoiceId,
      method: "manual",
      mpesa_receipt: "TCLEARAGCY",
      amount_kes: 3,
      paid_amount_kes: 3,
      status: "confirmed",
      confirmed_at: OLD,
      created_at: OLD,
    });
    target.payments.push(manual);
    target.billing_audit_log.push(
      await insertRow("billing_audit_log", {
        actor_user_id: adminId,
        action: "record_paybill",
        invoice_id: agencyPlan.invoiceId,
        payment_id: manual,
        reason: "Test activation",
        created_at: OLD,
      }),
    );
    const agencyListings = [await insertListing(member, agencyId), await insertListing(member, agencyId)];

    // Real money after the cut-off: a card payment, refunded. All of it stays.
    const payer = await insertUser("u_clear_payer");
    const realPlan = await insertPaidPlan({ userId: payer }, planId, new Date().toISOString());
    kept.subscriptions.push(realPlan.subscriptionId);
    kept.invoices.push(realPlan.invoiceId);
    const card = await insertRow("payments", {
      invoice_id: realPlan.invoiceId,
      method: "card",
      provider_reference: "VPKC-clear-test",
      amount_kes: 1,
      paid_amount_kes: 1,
      status: "refunded",
      confirmed_at: new Date().toISOString(),
    });
    kept.payments.push(card);
    kept.payment_events.push(
      await insertRow("payment_events", { payment_id: card, invoice_id: realPlan.invoiceId, event_type: "card_verify", payload: "{}" }),
    );
    kept.billing_audit_log.push(
      await insertRow("billing_audit_log", { actor_user_id: adminId, action: "refund_payment", payment_id: card, reason: "Test refund" }),
    );

    return {
      adminId,
      target,
      kept,
      targetInvoiceId: listerPlan.invoiceId,
      targetSubscriptionId: listerPlan.subscriptionId,
      pausedListingIds: [listerListing, ...agencyListings],
    };
  }

  async function idsIn(table: string, ids: string[]): Promise<string[]> {
    const result = await client.query<{ id: string }>(`select id::text from ${table} where id = any($1::uuid[])`, [ids]);
    return result.rows.map((row) => row.id);
  }

  /** Runs `fn`, which must throw, and rolls its work back without ending the test's transaction. */
  async function expectRefused(fn: () => Promise<unknown>, message: RegExp, kind: new (message: string) => Error = Error): Promise<void> {
    await client.query("SAVEPOINT refused");
    const error: unknown = await fn().then(
      () => null,
      (thrown: unknown) => thrown,
    );
    await client.query("ROLLBACK TO SAVEPOINT refused");
    expect(error).toBeInstanceOf(kind);
    expect((error as Error).message).toMatch(message);
  }

  function applyWith(expected: TableCounts) {
    return applySandboxClear(db, {
      cutoff: CUTOFF,
      expected,
      actorUserId: fx.adminId,
      archiveSchema: ARCHIVE,
      now: new Date(),
      lockTimeoutMs: 20_000,
    });
  }

  it("selects the sandbox rows, everything hanging off them, and nothing after the cut-off", async () => {
    const inventory = await findSandboxRows(db, CUTOFF);
    for (const table of CLEARED_TABLES) {
      expect(inventory.ids[table], table).toEqual(expect.arrayContaining(fx.target[table]));
      for (const id of fx.kept[table]) expect(inventory.ids[table], table).not.toContain(id);
    }
    expect(inventory.blockers).toEqual([]);
    expect(inventory.cardReferences).not.toContain("VPKC-clear-test");
    const agency = inventory.subscriptions.find((sub) => sub.owner === "agency t-clear-agency");
    expect(agency).toMatchObject({ kind: "listing", planCode: "t_clear_agency", publishedListings: 2, keptPlan: false });
    expect(inventory.subscriptions.find((sub) => sub.id === fx.targetSubscriptionId)?.owner).toBe("u•••@example.test");
  });

  it("archives and deletes the sandbox rows, pauses their listings and keeps the triggers on", async () => {
    const inventory = await findSandboxRows(db, CUTOFF);
    const result = await applyWith(inventory.counts);
    expect(result.counts).toEqual(inventory.counts);
    expect(result.pausedListings).toBeGreaterThanOrEqual(3);

    for (const table of CLEARED_TABLES) {
      expect(await idsIn(table, fx.target[table]), table).toEqual([]);
      expect((await idsIn(table, fx.kept[table])).sort(), table).toEqual([...fx.kept[table]].sort());
      const archived = await client.query<{ n: number }>(`select count(*)::int as n from ${ARCHIVE}.${table}`);
      expect(archived.rows[0].n, table).toBe(inventory.counts[table]);
    }

    const listings = await client.query<{ status: string; pause_reason: string }>(
      `select status, pause_reason from properties where id = any($1::uuid[])`,
      [fx.pausedListingIds],
    );
    expect(listings.rows).toEqual(fx.pausedListingIds.map(() => ({ status: "paused", pause_reason: "plan_lapsed" })));

    expect(await appendOnlyTriggersEnabled(db)).toBe(true);
    await expectRefused(() => client.query(`delete from payment_events where id = $1`, [fx.kept.payment_events[0]]), /append-only/);

    const records = await client.query<{ n: number }>(
      `select (select count(*) from payment_events where event_type = 'sandbox_clear')
            + (select count(*) from billing_audit_log where action = 'sandbox_clear' and actor_user_id = $1) as n`,
      [fx.adminId],
    );
    expect(Number(records.rows[0].n)).toBe(2);
  });

  it("refuses when a verification request is paid by a sandbox invoice", async () => {
    await client.query(`insert into verification_requests (lister_user_id, status, invoice_id) values ('u_clear_lister', 'payment_pending', $1)`, [
      fx.targetInvoiceId,
    ]);
    const inventory = await findSandboxRows(db, CUTOFF);
    expect(inventory.blockers.join()).toMatch(/verification request/);
    await expectRefused(() => applyWith(inventory.counts), /verification request/, SandboxClearRefused);
    expect(await idsIn("invoices", [fx.targetInvoiceId])).toEqual([fx.targetInvoiceId]);
    expect(await appendOnlyTriggersEnabled(db)).toBe(true);
  });

  it("refuses when a payment after the cut-off was made on a sandbox subscription", async () => {
    await insertRow("payments", { invoice_id: fx.targetInvoiceId, method: "card", provider_reference: "VPKC-clear-late", amount_kes: 1 });
    const inventory = await findSandboxRows(db, CUTOFF);
    await expectRefused(() => applyWith(inventory.counts), /after the cut-off/, SandboxClearRefused);
  });

  it("refuses and changes nothing when the rows differ from the dry run", async () => {
    const inventory = await findSandboxRows(db, CUTOFF);
    const stale = { ...inventory.counts, payments: inventory.counts.payments + 1 };
    await expectRefused(() => applyWith(stale), /rows changed since the dry run/, SandboxClearRefused);
    for (const table of CLEARED_TABLES) {
      expect((await idsIn(table, fx.target[table])).sort(), table).toEqual([...fx.target[table]].sort());
    }
    expect(await appendOnlyTriggersEnabled(db)).toBe(true);
    const schemas = await client.query(`select 1 from information_schema.schemata where schema_name = $1`, [ARCHIVE]);
    expect(schemas.rowCount).toBe(0);
  });
});

describe("sandbox clear helpers", () => {
  it("names the archive after the cut-off's Nairobi date", () => {
    expect(archiveSchemaFor(new Date("2026-12-31T21:00:00Z"))).toBe("sandbox_archive_20270101");
  });

  it("parses the dry run's --expect value and rejects partial or bad ones", () => {
    const value = "billing_audit_log=1,payment_events=9,billing_reminders=0,payments=2,invoices=2,subscriptions=1";
    expect(parseExpectedCounts(value)).toEqual({
      billing_audit_log: 1,
      payment_events: 9,
      billing_reminders: 0,
      payments: 2,
      invoices: 2,
      subscriptions: 1,
    });
    expect(parseExpectedCounts("payments=2")).toBeNull();
    expect(parseExpectedCounts(value.replace("payments=2", "payments=two"))).toBeNull();
    expect(parseExpectedCounts(`${value},plans=1`)).toBeNull();
  });
});
