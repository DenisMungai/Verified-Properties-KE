import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { DbExecutor } from "@/db/executor";
import { insertBillingAudit } from "@/db/queries/billing-admin";
import { ownerOf, pausePoolListings, recordPaymentEvent } from "@/db/queries/payments";
import { PAID_SUBSCRIPTION_STATUSES } from "@/lib/billing/constants";
import { maskEmail } from "@/lib/email/send";

/**
 * One-off go-live clear-out of the billing rows that never involved real money
 * (`prompts/go-live-clear-sandbox-billing.md`). Rows created before the cut-off, and every row
 * that hangs off one of them, are copied into an archive schema and deleted. The two append-only
 * triggers are switched off only inside the caller's transaction, so a failure rolls back to them
 * on. Run by `scripts/clear-sandbox-billing.ts`; nothing in the app calls this.
 */

/** Deleted in this order: every child before its parent. */
export const CLEARED_TABLES = [
  "billing_audit_log",
  "payment_events",
  "billing_reminders",
  "payments",
  "invoices",
  "subscriptions",
] as const;
export type ClearedTable = (typeof CLEARED_TABLES)[number];
export type TableCounts = Record<ClearedTable, number>;

export const APPEND_ONLY_TRIGGERS = [
  { table: "payment_events", trigger: "payment_events_append_only" },
  { table: "billing_audit_log", trigger: "billing_audit_log_append_only" },
] as const;

const ARCHIVE_SCHEMA = /^sandbox_archive_[0-9]{8}$/;

export interface SandboxSubscription {
  id: string;
  kind: string;
  planCode: string;
  status: string;
  /** A masked email or the agency slug; never a phone or a full email. */
  owner: string;
  ownerUserId: string | null;
  ownerAgencyId: string | null;
  /** Published listings in this plan's pool, paused by the clear unless `keptPlan`. */
  publishedListings: number;
  /** The same pool has a paid listing plan created after the cut-off, so nothing is paused. */
  keptPlan: boolean;
}

export interface SandboxInventory {
  ids: Record<ClearedTable, string[]>;
  counts: TableCounts;
  /** Rows of each table that stay. */
  kept: TableCounts;
  subscriptions: SandboxSubscription[];
  /** Confirmed or refunded card payments to look up in Paystack's Live mode before applying. */
  cardReferences: string[];
  /** Anything here makes the apply refuse. */
  blockers: string[];
}

type Row = Record<string, unknown>;

async function rows<T extends Row>(db: DbExecutor, query: SQL): Promise<T[]> {
  const result = (await db.execute(query)) as unknown as { rows: T[] };
  return result.rows;
}

/** A Postgres uuid[] literal; the values are ids read back from the database. */
function uuidArray(ids: string[]): SQL {
  return sql`${`{${ids.join(",")}}`}::uuid[]`;
}

function emptyCounts(): TableCounts {
  return Object.fromEntries(CLEARED_TABLES.map((table) => [table, 0])) as TableCounts;
}

/** The archive schema for a cut-off: its Nairobi date, so 2026-12-31T21:00Z is `sandbox_archive_20270101`. */
export function archiveSchemaFor(cutoff: Date): string {
  const nairobi = new Date(cutoff.getTime() + 3 * 60 * 60 * 1000);
  return `sandbox_archive_${nairobi.toISOString().slice(0, 10).replace(/-/g, "")}`;
}

/**
 * Everything the clear would remove. A table's target rows are those created before the cut-off
 * plus any that reference a target row, so a later reminder or event on a sandbox subscription
 * goes with it. Read-only.
 */
export async function findSandboxRows(db: DbExecutor, cutoff: Date): Promise<SandboxInventory> {
  const at = cutoff.toISOString();
  const targets = await rows<{ tbl: ClearedTable; id: string }>(
    db,
    sql`
    with
      subs as (select id from subscriptions where created_at < ${at}::timestamptz),
      invs as (
        select id from invoices
        where created_at < ${at}::timestamptz or subscription_id in (select id from subs)),
      pays as (
        select id from payments
        where created_at < ${at}::timestamptz or invoice_id in (select id from invs)),
      events as (
        select id from payment_events
        where created_at < ${at}::timestamptz
          or payment_id in (select id from pays)
          or invoice_id in (select id from invs)
          or payload->>'subscriptionId' in (select id::text from subs)),
      audits as (
        select id from billing_audit_log
        where created_at < ${at}::timestamptz
          or subscription_id in (select id from subs)
          or invoice_id in (select id from invs)
          or payment_id in (select id from pays)),
      reminders as (
        select id from billing_reminders
        where created_at < ${at}::timestamptz or subscription_id in (select id from subs))
    select 'subscriptions' as tbl, id::text from subs
    union all select 'invoices', id::text from invs
    union all select 'payments', id::text from pays
    union all select 'payment_events', id::text from events
    union all select 'billing_audit_log', id::text from audits
    union all select 'billing_reminders', id::text from reminders`,
  );

  const ids = Object.fromEntries(CLEARED_TABLES.map((table) => [table, [] as string[]])) as Record<ClearedTable, string[]>;
  for (const row of targets) ids[row.tbl].push(row.id);
  const counts = emptyCounts();
  for (const table of CLEARED_TABLES) counts[table] = ids[table].length;

  return {
    ids,
    counts,
    kept: await keptCounts(db, counts),
    subscriptions: await describeSubscriptions(db, ids.subscriptions, at),
    cardReferences: await cardReferences(db, ids.payments),
    blockers: await findBlockers(db, ids, at),
  };
}

async function keptCounts(db: DbExecutor, targets: TableCounts): Promise<TableCounts> {
  const [totals] = await rows<Record<ClearedTable, number>>(
    db,
    sql`select
      (select count(*) from billing_audit_log)::int as billing_audit_log,
      (select count(*) from payment_events)::int as payment_events,
      (select count(*) from billing_reminders)::int as billing_reminders,
      (select count(*) from payments)::int as payments,
      (select count(*) from invoices)::int as invoices,
      (select count(*) from subscriptions)::int as subscriptions`,
  );
  const kept = emptyCounts();
  for (const table of CLEARED_TABLES) kept[table] = Number(totals[table]) - targets[table];
  return kept;
}

async function describeSubscriptions(db: DbExecutor, ids: string[], at: string): Promise<SandboxSubscription[]> {
  if (ids.length === 0) return [];
  const found = await rows<{
    id: string;
    kind: string;
    plan_code: string;
    status: string;
    email: string | null;
    slug: string | null;
    owner_user_id: string | null;
    owner_agency_id: string | null;
    published: number;
    kept_plan: boolean;
  }>(
    db,
    sql`
    select s.id, s.kind, p.code as plan_code, s.status, u.email, a.slug,
      s.owner_user_id, s.owner_agency_id::text as owner_agency_id,
      (select count(*) from properties pr
        where pr.status = 'published'
          and (pr.agency_id = s.owner_agency_id or (s.owner_agency_id is null and pr.owner_user_id = s.owner_user_id))
      )::int as published,
      exists (
        select 1 from subscriptions k
        where k.created_at >= ${at}::timestamptz and k.kind = 'listing'
          and k.status in (${sql.join(PAID_SUBSCRIPTION_STATUSES.map((s) => sql`${s}`), sql`, `)})
          and (k.owner_agency_id = s.owner_agency_id or k.owner_user_id = s.owner_user_id)
      ) as kept_plan
    from subscriptions s
    join plans p on p.id = s.plan_id
    left join users u on u.id = s.owner_user_id
    left join agencies a on a.id = s.owner_agency_id
    where s.id = any(${uuidArray(ids)})
    order by s.created_at`,
  );
  return found.map((row) => ({
    id: row.id,
    kind: row.kind,
    planCode: row.plan_code,
    status: row.status,
    owner: row.slug ? `agency ${row.slug}` : row.email ? maskEmail(row.email) : "unknown",
    ownerUserId: row.owner_user_id,
    ownerAgencyId: row.owner_agency_id,
    publishedListings: row.kind === "listing" ? Number(row.published) : 0,
    keptPlan: Boolean(row.kept_plan),
  }));
}

async function cardReferences(db: DbExecutor, paymentIds: string[]): Promise<string[]> {
  if (paymentIds.length === 0) return [];
  const found = await rows<{ reference: string }>(
    db,
    sql`select provider_reference as reference from payments
      where id = any(${uuidArray(paymentIds)}) and method = 'card'
        and status in ('confirmed', 'refunded', 'credited') and provider_reference is not null
      order by created_at`,
  );
  return found.map((row) => row.reference);
}

async function findBlockers(db: DbExecutor, ids: Record<ClearedTable, string[]>, at: string): Promise<string[]> {
  const blockers: string[] = [];
  if (ids.invoices.length > 0) {
    const reviews = await rows<{ id: string }>(
      db,
      sql`select id::text from verification_requests where invoice_id = any(${uuidArray(ids.invoices)}) order by id`,
    );
    for (const review of reviews) blockers.push(`verification request ${review.id} is paid by a sandbox invoice`);
  }
  if (ids.payments.length > 0) {
    const late = await rows<{ id: string }>(
      db,
      sql`select id::text from payments
        where id = any(${uuidArray(ids.payments)}) and created_at >= ${at}::timestamptz
        order by created_at`,
    );
    for (const payment of late) blockers.push(`payment ${payment.id} was made after the cut-off on a sandbox subscription`);
  }
  return blockers;
}

export interface ApplyOptions {
  cutoff: Date;
  /** The dry run's counts; the apply stops if the rows changed since. */
  expected: TableCounts;
  actorUserId: string;
  archiveSchema: string;
  now: Date;
  lockTimeoutMs?: number;
  statementTimeoutMs?: number;
}

export interface ApplyResult {
  counts: TableCounts;
  pausedListings: number;
}

export class SandboxClearRefused extends Error {
  override name = "SandboxClearRefused";
}

/** Runs the clear. The caller owns the transaction: commit on success, roll back on any throw. */
export async function applySandboxClear(tx: DbExecutor, options: ApplyOptions): Promise<ApplyResult> {
  if (!ARCHIVE_SCHEMA.test(options.archiveSchema)) throw new SandboxClearRefused(`bad archive schema name ${options.archiveSchema}`);
  await tx.execute(sql.raw(`set local lock_timeout = '${Math.trunc(options.lockTimeoutMs ?? 5_000)}ms'`));
  await tx.execute(sql.raw(`set local statement_timeout = '${Math.trunc(options.statementTimeoutMs ?? 60_000)}ms'`));

  const inventory = await findSandboxRows(tx, options.cutoff);
  if (inventory.blockers.length > 0) throw new SandboxClearRefused(inventory.blockers.join("; "));
  const changed = CLEARED_TABLES.filter((table) => inventory.counts[table] !== options.expected[table]);
  if (changed.length > 0) {
    const detail = changed.map((table) => `${table} ${options.expected[table]}→${inventory.counts[table]}`).join(", ");
    throw new SandboxClearRefused(`rows changed since the dry run: ${detail}`);
  }

  await archiveRows(tx, options.archiveSchema, inventory.ids);
  await setAppendOnlyTriggers(tx, "disable");
  for (const table of CLEARED_TABLES) {
    if (table === "subscriptions") continue;
    await deleteRows(tx, table, inventory.ids[table]);
  }
  const pausedListings = await pauseLapsedPools(tx, inventory.subscriptions, options.now);
  await deleteRows(tx, "subscriptions", inventory.ids.subscriptions);
  await setAppendOnlyTriggers(tx, "enable");

  await recordClear(tx, options, inventory.counts, pausedListings);
  return { counts: inventory.counts, pausedListings };
}

async function archiveRows(tx: DbExecutor, schema: string, ids: Record<ClearedTable, string[]>): Promise<void> {
  await tx.execute(sql`create schema ${sql.identifier(schema)}`);
  for (const table of CLEARED_TABLES) {
    const archived = sql`${sql.identifier(schema)}.${sql.identifier(table)}`;
    await tx.execute(sql`create table ${archived} (like public.${sql.identifier(table)})`);
    if (ids[table].length > 0) {
      await tx.execute(
        sql`insert into ${archived} select * from public.${sql.identifier(table)} where id = any(${uuidArray(ids[table])})`,
      );
    }
  }
}

async function setAppendOnlyTriggers(tx: DbExecutor, mode: "disable" | "enable"): Promise<void> {
  for (const { table, trigger } of APPEND_ONLY_TRIGGERS) {
    await tx.execute(sql`alter table ${sql.identifier(table)} ${sql.raw(mode)} trigger ${sql.identifier(trigger)}`);
  }
}

async function deleteRows(tx: DbExecutor, table: ClearedTable, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.execute(sql`delete from public.${sql.identifier(table)} where id = any(${uuidArray(ids)})`);
}

/** A listing plan's pool loses its plan, so its published listings pause as a lapsed plan's do. */
async function pauseLapsedPools(tx: DbExecutor, subs: SandboxSubscription[], now: Date): Promise<number> {
  const done = new Set<string>();
  let paused = 0;
  for (const sub of subs) {
    if (sub.kind !== "listing" || sub.keptPlan) continue;
    const pool = ownerOf(sub);
    const key = pool.kind === "agency" ? `agency:${pool.agencyId}` : `user:${pool.userId}`;
    if (done.has(key)) continue;
    done.add(key);
    paused += (await pausePoolListings(tx, pool, now)).length;
  }
  return paused;
}

async function recordClear(tx: DbExecutor, options: ApplyOptions, counts: TableCounts, pausedListings: number): Promise<void> {
  const cutoff = options.cutoff.toISOString();
  await recordPaymentEvent(tx, {
    eventType: "sandbox_clear",
    payload: { cutoff, archiveSchema: options.archiveSchema, counts, pausedListings },
  });
  await insertBillingAudit(tx, {
    actorUserId: options.actorUserId,
    action: "sandbox_clear",
    reason:
      `Cleared billing rows created before ${cutoff} that moved no money ` +
      `(prompts/go-live-clear-sandbox-billing.md); archived in ${options.archiveSchema}.`,
  });
}

/** True when both append-only triggers are on (`tgenabled = 'O'`). */
export async function appendOnlyTriggersEnabled(db: DbExecutor): Promise<boolean> {
  const names = APPEND_ONLY_TRIGGERS.map((t) => t.trigger);
  const found = await rows<{ tgname: string; tgenabled: string }>(
    db,
    sql`select tgname, tgenabled from pg_trigger
      where not tgisinternal and tgname in (${sql.join(names.map((n) => sql`${n}`), sql`, `)})`,
  );
  return names.every((name) => found.some((row) => row.tgname === name && row.tgenabled === "O"));
}

/** Rows of each table still created before the cut-off: all zero after a clear. */
export async function countBeforeCutoff(db: DbExecutor, cutoff: Date): Promise<TableCounts> {
  const at = cutoff.toISOString();
  const counts = emptyCounts();
  for (const table of CLEARED_TABLES) {
    const [row] = await rows<{ n: number }>(
      db,
      sql`select count(*)::int as n from public.${sql.identifier(table)} where created_at < ${at}::timestamptz`,
    );
    counts[table] = Number(row.n);
  }
  return counts;
}

/** `billing_audit_log=2,payment_events=9,…` → counts; null when a table is missing or a value is not a whole number. */
export function parseExpectedCounts(value: string): TableCounts | null {
  const counts = emptyCounts();
  const seen = new Set<string>();
  for (const part of value.split(",")) {
    const [table, n] = part.split("=").map((s) => s.trim());
    if (!(CLEARED_TABLES as readonly string[]).includes(table) || !/^[0-9]+$/.test(n ?? "")) return null;
    counts[table as ClearedTable] = Number(n);
    seen.add(table);
  }
  return seen.size === CLEARED_TABLES.length ? counts : null;
}

export function formatCounts(counts: TableCounts): string {
  return CLEARED_TABLES.map((table) => `${table}=${counts[table]}`).join(",");
}
