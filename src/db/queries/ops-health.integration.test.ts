import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DbExecutor } from "@/db/executor";
import * as schema from "@/db/schema";
import { pingDatabase, readWebhookStats } from "./ops-health";

/**
 * The ops health reads (prompt S21 requirement 3; the webhook stall check from prompt
 * `paystack-webhook-stall-check`) against the Neon test branch (TEST_DATABASE_URL). Each test runs
 * in a transaction that is rolled back.
 */
const url = process.env.TEST_DATABASE_URL;

/** Fixed, so the judging window (15–120 minutes before this) is explicit in every insert. */
const NOW = new Date("2026-12-01T12:00:00Z");
const minutesBefore = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString();

describe.skipIf(!url)("ops health reads (integration)", { timeout: 60_000 }, () => {
  const client = new Client({ connectionString: url });
  const db = drizzle({ client, schema }) as unknown as DbExecutor;
  let invoiceId = "";

  const one = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> =>
    (await client.query<T>(sql, params)).rows[0];

  /** A confirmed card payment, `minutes` before NOW. Returns its id. */
  const confirmedCard = async (reference: string, minutes: number): Promise<string> =>
    (
      await one<{ id: string }>(
        `insert into payments (invoice_id, method, provider_reference, amount_kes, status, confirmed_at)
         values ($1, 'card', $2, 2, 'confirmed', $3) returning id`,
        [invoiceId, reference, minutesBefore(minutes)],
      )
    ).id;

  const event = async (paymentId: string | null, eventType: string, payload: unknown, minutes: number): Promise<void> => {
    await client.query(`insert into payment_events (payment_id, event_type, payload, created_at) values ($1, $2, $3, $4)`, [
      paymentId,
      eventType,
      JSON.stringify(payload),
      minutesBefore(minutes),
    ]);
  };

  beforeAll(async () => {
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  beforeEach(async () => {
    await client.query("BEGIN");
    const plan = await one<{ id: string }>(
      `insert into plans (code, name, kind, price_kes, listing_limit) values ('t_ops_starter', 'Ops', 'listing', 2, 3) returning id`,
    );
    await client.query(`insert into users (id, name, email) values ('t-ops-user', 'Ops', 't-ops-user@ops.test')`);
    const sub = await one<{ id: string }>(
      `insert into subscriptions (owner_user_id, kind, plan_id) values ('t-ops-user', 'listing', $1) returning id`,
      [plan.id],
    );
    invoiceId = (
      await one<{ id: string }>(`insert into invoices (subscription_id, plan_id, amount_kes) values ($1, $2, 2) returning id`, [
        sub.id,
        plan.id,
      ])
    ).id;
  });
  afterEach(async () => {
    await client.query("ROLLBACK");
  });

  it("answers the database ping", async () => {
    await expect(pingDatabase(db)).resolves.toBeUndefined();
  });

  it("counts nothing on a quiet database", async () => {
    await expect(readWebhookStats(db, NOW)).resolves.toEqual({ confirmed: 0, missing: 0, rejected: 0 });
  });

  it("counts confirmations in the window, and only those without a card_webhook event", async () => {
    const withWebhook = await confirmedCard("t-ops-ref-1", 30);
    await confirmedCard("t-ops-ref-2", 30);
    await event(withWebhook, "card_webhook", { event: "charge.success" }, 30);
    // A card_verify event is not a webhook: this payment was rescued by the job.
    await expect(readWebhookStats(db, NOW)).resolves.toEqual({ confirmed: 2, missing: 1, rejected: 0 });
  });

  it("ignores a confirmation inside the grace, or older than the window", async () => {
    await confirmedCard("t-ops-ref-3", 5);
    await confirmedCard("t-ops-ref-4", 180);
    await expect(readWebhookStats(db, NOW)).resolves.toEqual({ confirmed: 0, missing: 0, rejected: 0 });
  });

  it("counts refused webhooks, for the card route only", async () => {
    await event(null, "callback_rejected", { route: "card-webhook", reason: "ip_not_allowed" }, 10);
    await event(null, "callback_rejected", { route: "something-else", reason: "ip_not_allowed" }, 10);
    await expect(readWebhookStats(db, NOW)).resolves.toEqual({ confirmed: 0, missing: 0, rejected: 1 });
  });
});
