import "server-only";
import { sql } from "drizzle-orm";
import type { DbExecutor } from "@/db/executor";
import { WEBHOOK_GRACE_MS, WEBHOOK_WINDOW_MS, type JobHealth, type WebhookStats } from "@/lib/monitoring/rules";
import { JOB_NAMES, type JobName } from "@/lib/jobs/types";
import { jobOverview } from "./job-runs";
import { DAY_MS } from "@/lib/time";

/** Reads for the ops health check (prompt S21 requirement 3). Counts and timestamps only. */


/** Database reachable: one trivial query. */
export async function pingDatabase(db: DbExecutor): Promise<void> {
  await db.execute(sql`select 1`);
}

export async function readJobHealth(db: DbExecutor, now: Date): Promise<ReadonlyMap<JobName, JobHealth>> {
  const overview = await jobOverview(db, new Date(now.getTime() - DAY_MS));
  return new Map(
    JOB_NAMES.map((job) => {
      const latest = overview.latest.get(job);
      return [job, { lastFinished: overview.lastFinished.get(job), hasRun: Boolean(latest), latestStatus: latest?.status }];
    }),
  );
}

/**
 * Paystack webhook health (prompt `paystack-webhook-stall-check`): card payments confirmed in the
 * judging window, how many of those have no `card_webhook` event, and how many signed webhooks the
 * IP allowlist refused. A webhook whose reference matched no payment has a null `payment_id`, so it
 * counts as missing — a reference we cannot match is itself a fault.
 *
 * The `not exists` is served by payment_events_payment_idx. Neither `payments.confirmed_at` nor
 * `payment_events.created_at` carries an index for this: both tables are small, the hourly ops
 * monitor runs this 24 times a day, and an index would mean a migration to apply to dev, test and
 * production.
 */
export async function readWebhookStats(db: DbExecutor, now: Date): Promise<WebhookStats> {
  const from = new Date(now.getTime() - WEBHOOK_WINDOW_MS).toISOString();
  const to = new Date(now.getTime() - WEBHOOK_GRACE_MS).toISOString();
  const result = (await db.execute(sql`
    select
      (select count(*)::int from payments p
        where p.method = 'card' and p.status = 'confirmed'
          and p.confirmed_at >= ${from}::timestamptz and p.confirmed_at < ${to}::timestamptz) as confirmed,
      (select count(*)::int from payments p
        where p.method = 'card' and p.status = 'confirmed'
          and p.confirmed_at >= ${from}::timestamptz and p.confirmed_at < ${to}::timestamptz
          and not exists (
            select 1 from payment_events e
            where e.payment_id = p.id and e.event_type = 'card_webhook'
          )) as missing,
      (select count(*)::int from payment_events e
        where e.event_type = 'callback_rejected'
          and e.created_at >= ${from}::timestamptz
          and e.payload->>'route' = 'card-webhook') as rejected`)) as unknown as {
    rows: { confirmed: number; missing: number; rejected: number }[];
  };
  const row = result.rows[0] ?? { confirmed: 0, missing: 0, rejected: 0 };
  return { confirmed: Number(row.confirmed), missing: Number(row.missing), rejected: Number(row.rejected) };
}
