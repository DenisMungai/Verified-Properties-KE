import type { JobName } from "./types";
import { WAKE_FLOOR_MIN } from "./wake";

/**
 * QStash schedules (prompt S9 decision 14; intervals widened by prompt `free-tier-hosting` part B,
 * then aligned on 2026-12-25 after the Free plan's 100 CU-hours ran out on 21 December).
 * Crons are UTC; Nairobi is UTC+3 with no daylight saving. Registered by `npm run jobs:schedule`.
 *
 * 149 deliveries a day against QStash's free 500: 48 `notifications` (every 30 minutes), 48
 * `payment-checks` (every 30), 24 each for the two hourly jobs, and one each for the five daily
 * ones. Both polling jobs sit behind the Redis wake gate, so most of those ticks finish without
 * opening a database connection (`src/lib/jobs/wake.ts`).
 *
 * **Alignment matters as much as frequency.** Neon suspends the compute after 5 clear minutes, so
 * what costs CU-hours is the number of separate wake *windows*, not the number of ticks. Every job
 * that opens a connection is therefore pinned to the top of the hour (:00 and :02) or to :30, and
 * the gated pair ticks only at :00/:30. Their hourly floor run (`WAKE_FLOOR_MIN`) is pinned to the
 * :00 tick, the first of its clock slot (`floorDue` in `wake.ts`), so it shares the top-of-hour
 * window and only real work wakes the compute at :30. Jobs that must keep their order are spaced 2
 * minutes, not 5: far enough apart to stay sequential, close enough to share one window. Adding a
 * job on some other minute adds a window and costs roughly 3 CU-hours a month, so put new work on
 * an existing minute unless it genuinely cannot wait.
 *
 * Neither interval delays a business rule past its stated window. A message alert is due
 * `ALERT_DELAY_MIN` (5 minutes) after the message, and §6 states no deadline for it; the gate arms
 * on the send, so the first tick after that sends it. Payment confirmation does not wait for
 * `payment-checks` at all: the webhook route settles in its own `after()` and the browser's
 * poller settles the payer's own checkout. This job is the backstop for a callback that never
 * arrived, and both grace expiry and the verification lifecycle keep their own schedules.
 */
export const JOB_SCHEDULES: Record<JobName, { cron: string; nairobi: string }> = {
  "grace-expiry": { cron: "0 * * * *", nairobi: "hourly at :00" },
  // Two minutes after grace-expiry, which may lapse the subscription it then reads.
  "plan-changes": { cron: "2 * * * *", nairobi: "hourly at :02" },
  "payment-checks": { cron: "*/30 * * * *", nairobi: "every 30 minutes" },
  "renewal-reminders": { cron: "0 4 * * *", nairobi: "07:00" },
  reconciliation: { cron: "0 22 * * *", nairobi: "01:00" },
  "storage-cleanup": { cron: "0 0 * * *", nairobi: "03:00" },
  "verification-lifecycle": { cron: "2 4 * * *", nairobi: "07:02" },
  notifications: { cron: "*/30 * * * *", nairobi: "every 30 minutes" },
  "review-reminders": { cron: "0 5 * * *", nairobi: "08:00" },
};

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/**
 * How often each job runs, for the admin page's "Overdue" check (2× this with no finished run).
 * The two gated jobs are the wake-gate floor, not their cron: they still fire every 30 minutes,
 * but a tick with nothing due finishes without writing a run (prompt `jobs-redis-wake-gate`), so
 * only the floor says how stale "no finished run" may legitimately get.
 */
export const JOB_INTERVAL_MS: Record<JobName, number> = {
  "grace-expiry": HOUR,
  "plan-changes": HOUR,
  "payment-checks": WAKE_FLOOR_MIN * MINUTE,
  "renewal-reminders": 24 * HOUR,
  reconciliation: 24 * HOUR,
  "storage-cleanup": 24 * HOUR,
  "verification-lifecycle": 24 * HOUR,
  notifications: WAKE_FLOOR_MIN * MINUTE,
  "review-reminders": 24 * HOUR,
};

export const SCHEDULE_ID_PREFIX = "vpk-";

export function scheduleIdFor(job: JobName): string {
  return `${SCHEDULE_ID_PREFIX}${job}`;
}

export const JOBS_PATH = "/api/jobs";

/** Each schedule is retried this many times with QStash's backoff when the route returns 5xx. */
export const JOB_RETRIES = 3;

/** QStash can only call a public HTTPS URL. */
export function scheduleBaseUrl(raw: string): { ok: true; base: string } | { ok: false; message: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, message: `Not a URL: ${raw}` };
  }
  if (url.protocol !== "https:") return { ok: false, message: "The base URL must be https:// (QStash calls it from the internet)." };
  if (["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].includes(url.hostname)) {
    return { ok: false, message: "QStash can't reach localhost. Use your deployed URL, or test locally with npm run jobs:run." };
  }
  return { ok: true, base: url.origin };
}
