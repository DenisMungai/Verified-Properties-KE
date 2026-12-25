/**
 * Operations health rules (prompt S21 decision 3). Pure: the route gathers the inputs, these
 * decide. The response carries check names, job names and counts only, never ids or personal data.
 */
import { isOverdue } from "@/lib/jobs/admin-view";
import { JOB_INTERVAL_MS } from "@/lib/jobs/schedules";
import { JOB_NAMES, type JobName } from "@/lib/jobs/types";

const MINUTE_MS = 60_000;

/**
 * Card payments are judged by their confirmation: old enough for Paystack's webhook to have
 * arrived, recent enough to matter (prompt `paystack-webhook-stall-check`). The grace also absorbs
 * the ordinary race where the payer's return page confirms seconds before the webhook lands, and it
 * matches `CARD_VERIFY_AFTER_MS`, so a payment the `payment-checks` job had to rescue is judged no
 * earlier than the job could have rescued it.
 */
export const WEBHOOK_WINDOW_MS = 120 * MINUTE_MS;
export const WEBHOOK_GRACE_MS = 15 * MINUTE_MS;
/** Fewer confirmations than this in the window says nothing (no traffic is not an outage). */
export const WEBHOOK_MIN_CONFIRMED = 2;
/** Webhooks are "stalled" when at least this share of confirmations, and at least the minimum, got none. */
export const WEBHOOK_MISSING_SHARE = 0.5;

export type CheckName = "database" | "jobs_overdue" | "jobs_failing" | "payment_webhooks";
export type CheckState = "ok" | "fail";

export interface WebhookStats {
  /** Card payments confirmed in the judging window. */
  confirmed: number;
  /** Of those, how many have no `card_webhook` event. */
  missing: number;
  /** Webhooks Paystack signed that the IP allowlist refused, in the window. */
  rejected: number;
}

export interface JobHealth {
  /** Last run that finished ok or skipped. */
  lastFinished: Date | undefined;
  hasRun: boolean;
  latestStatus: string | undefined;
}

export interface OpsInputs {
  jobs: ReadonlyMap<JobName, JobHealth>;
  webhooks: WebhookStats;
}

export interface OpsResult {
  ok: boolean;
  checks: Record<CheckName, CheckState>;
  overdueJobs: JobName[];
  failingJobs: JobName[];
  webhooks: WebhookStats;
}

/**
 * Money moved, so Paystack had something to tell us and it never arrived. An abandoned checkout
 * cannot trip this, because it never confirms — which is why the old `payment_callbacks` check,
 * which counted STK pushes instead, had no Paystack equivalent. A refused webhook trips it on its
 * own: the IP allowlist is applied after the signature passes, so a rejection is a body Paystack
 * genuinely signed, and the allowlist is static, so one refusal means all of them are refused.
 */
export function webhooksStalled({ confirmed, missing, rejected }: WebhookStats): boolean {
  if (rejected > 0) return true;
  if (confirmed < WEBHOOK_MIN_CONFIRMED) return false;
  return missing >= WEBHOOK_MIN_CONFIRMED && missing / confirmed >= WEBHOOK_MISSING_SHARE;
}

export function evaluateOps(inputs: OpsInputs, now: Date): OpsResult {
  const overdueJobs = JOB_NAMES.filter((job) => {
    const health = inputs.jobs.get(job);
    return isOverdue(health?.lastFinished, health?.hasRun ?? false, JOB_INTERVAL_MS[job], now);
  });
  const failingJobs = JOB_NAMES.filter((job) => inputs.jobs.get(job)?.latestStatus === "failed");
  const checks: Record<CheckName, CheckState> = {
    database: "ok",
    jobs_overdue: overdueJobs.length ? "fail" : "ok",
    jobs_failing: failingJobs.length ? "fail" : "ok",
    payment_webhooks: webhooksStalled(inputs.webhooks) ? "fail" : "ok",
  };
  return { ok: Object.values(checks).every((c) => c === "ok"), checks, overdueJobs, failingJobs, webhooks: inputs.webhooks };
}

/** When the database can't be read, every other check is unknown, so only `database` fails. */
export const DATABASE_DOWN: OpsResult = {
  ok: false,
  checks: { database: "fail", jobs_overdue: "ok", jobs_failing: "ok", payment_webhooks: "ok" },
  overdueJobs: [],
  failingJobs: [],
  webhooks: { confirmed: 0, missing: 0, rejected: 0 },
};

export interface OpsDeps {
  readJobs: (now: Date) => Promise<ReadonlyMap<JobName, JobHealth>>;
  readWebhooks: (now: Date) => Promise<WebhookStats>;
}

export async function runOpsChecks(deps: OpsDeps, now: Date): Promise<OpsResult> {
  try {
    const [jobs, webhooks] = await Promise.all([deps.readJobs(now), deps.readWebhooks(now)]);
    return evaluateOps({ jobs, webhooks }, now);
  } catch {
    return DATABASE_DOWN;
  }
}

/** The JSON body for the ops route: names, states, and the webhook counts when that check fails. */
export function opsBody(result: OpsResult): Record<string, unknown> {
  return {
    status: result.ok ? "ok" : "fail",
    checks: result.checks,
    ...(result.overdueJobs.length ? { overdueJobs: result.overdueJobs } : {}),
    ...(result.failingJobs.length ? { failingJobs: result.failingJobs } : {}),
    ...(result.checks.payment_webhooks === "fail" ? { webhooks: result.webhooks } : {}),
  };
}
