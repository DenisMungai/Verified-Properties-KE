import "server-only";
import { Redis } from "@upstash/redis";
import { errorName } from "@/lib/log";
import { ALERT_DELAY_MIN, MINUTE_MS } from "@/lib/notifications/constants";
import type { JobName } from "./types";

/**
 * Wake gate for the polling jobs (prompt `jobs-redis-wake-gate`).
 *
 * `notifications` fired every 5 minutes and `payment-checks` every 15, and `runJob` writes a
 * `job_runs` row on every run, so Postgres never got the 5 clear minutes Neon's scale to zero
 * needs: the compute ran 99.7% of December and used 110.2 of the Free plan's 100 CU-hours per
 * project. Prompt `free-tier-hosting` widened the crons to every 15 and 30 minutes on top of this
 * gate; the two work together, and neither alone is enough.
 *
 * Producers record *when* work becomes due (a message is alertable after `ALERT_DELAY_MIN`, a
 * failed delivery after its backoff, a payment once its settle threshold passes) and the gate lets
 * a tick return without opening a connection until then.
 *
 * Two rules keep this safe:
 * - Redis unconfigured, unreachable or inconclusive means **run** — an outage costs CU-hours, it
 *   never drops a notification.
 * - A floor run once per `WAKE_FLOOR_MIN` clock slot, pinned to the slot's first tick, ignores the
 *   marker entirely, so a marker lost to eviction or a producer nobody hooked up makes work late by
 *   at most an hour, never lost.
 *
 * The floor is a clock slot, not "60 minutes since the last run" (prompt `wake-gate-hour-slot`).
 * QStash delivers a few seconds after the cron minute, by a varying amount, so an elapsed-time
 * check refused about half the :00 ticks by a second and pushed the floor run onto :30: a second
 * Neon wake window in that hour, when :00 is already one.
 */

export const GATED_JOBS = ["notifications", "payment-checks"] as const satisfies readonly JobName[];

export type GatedJob = (typeof GATED_JOBS)[number];

export function isGatedJob(name: JobName): name is GatedJob {
  return (GATED_JOBS as readonly JobName[]).includes(name);
}

/** A gated job runs at least this often even with no marker (decision 5). */
export const WAKE_FLOOR_MIN = 60;

/**
 * How far either side of a slot boundary a tick or a recorded run may land and still count for
 * that slot: covers QStash delivery jitter and retries, and stays under half the 30-minute tick
 * spacing so a :30 tick can never pass for the next slot's :00.
 */
export const FLOOR_SLACK_MIN = 5;

if (FLOOR_SLACK_MIN <= 0 || FLOOR_SLACK_MIN * 2 >= WAKE_FLOOR_MIN) {
  throw new Error("FLOOR_SLACK_MIN must be positive and under half of WAKE_FLOOR_MIN");
}

/**
 * Whether the floor owes a gated job a run: it has not run since its current slot began. Slots are
 * `WAKE_FLOOR_MIN` long and aligned to the epoch (UTC clock hours for 60), with `FLOOR_SLACK_MIN`
 * either side of the boundary so a tick a few seconds early or late lands in the right slot.
 */
export function floorDue(ranAt: number | null, now: number): boolean {
  if (ranAt === null) return true;
  const slot = WAKE_FLOOR_MIN * MINUTE_MS;
  const slack = FLOOR_SLACK_MIN * MINUTE_MS;
  const slotStart = Math.floor((now + slack) / slot) * slot;
  return ranAt < slotStart - slack;
}

/** Nothing in Redis outlives this, so a stale marker can't pin the gate open forever. */
const KEY_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface WakeDecision {
  run: boolean;
  /** The marker read at decision time, so `settle` can leave a producer's mid-run write alone. */
  marker: string | null;
}

export interface WakeGate {
  /** Work for `job` may exist from `dueAt` onward. Keeps the earliest pending time. */
  schedule(job: GatedJob, dueAt: Date): Promise<void>;
  /** Decide whether to touch Postgres now; records the run when it answers `true`. */
  shouldRun(job: GatedJob, now: Date): Promise<WakeDecision>;
  /** After a real run: `nextDue` null clears the marker, a date re-arms it. */
  settle(job: GatedJob, marker: string | null, nextDue: Date | null): Promise<void>;
}

/** What the gated job hands back so it can settle its own marker. */
export interface JobWake {
  gate: WakeGate;
  marker: string | null;
}

const dueKey = (job: GatedJob): string => `vpk:wake:due:${job}`;
const ranKey = (job: GatedJob): string => `vpk:wake:ran:${job}`;

/** Set only when sooner than what's there (or nothing is). */
const SCHEDULE_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if not current or tonumber(ARGV[1]) < tonumber(current) then
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
end
return 1
`;

/** Clear only if untouched since the run started, so a producer's write survives. */
const CLEAR_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  redis.call('DEL', KEYS[1])
end
return 1
`;

function millis(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function createUpstashWakeGate(redis: Redis): WakeGate {
  const gate: WakeGate = {
    async schedule(job, dueAt) {
      try {
        await redis.eval(SCHEDULE_SCRIPT, [dueKey(job)], [String(dueAt.getTime()), String(KEY_TTL_SECONDS)]);
      } catch (error) {
        // The floor still runs the job, so a lost marker only delays it.
        console.error(`[jobs] ${job} wake not scheduled error=${errorName(error)}`);
      }
    },

    async shouldRun(job, now) {
      let due: string | null;
      let ran: string | null;
      try {
        [due, ran] = await redis.mget<[string | null, string | null]>(dueKey(job), ranKey(job));
      } catch (error) {
        console.error(`[jobs] ${job} wake unreadable, running error=${errorName(error)}`);
        return { run: true, marker: null };
      }

      const dueAt = millis(due);
      const ranAt = millis(ran);
      const floorPassed = floorDue(ranAt, now.getTime());
      const workDue = dueAt !== null && dueAt <= now.getTime();
      if (!floorPassed && !workDue) return { run: false, marker: due };

      try {
        await redis.set(ranKey(job), String(now.getTime()), { ex: KEY_TTL_SECONDS });
      } catch (error) {
        console.error(`[jobs] ${job} wake run not recorded error=${errorName(error)}`);
      }
      return { run: true, marker: due };
    },

    async settle(job, marker, nextDue) {
      try {
        if (marker !== null) await redis.eval(CLEAR_SCRIPT, [dueKey(job)], [marker]);
      } catch (error) {
        console.error(`[jobs] ${job} wake not cleared error=${errorName(error)}`);
      }
      if (nextDue) await gate.schedule(job, nextDue);
    },
  };
  return gate;
}

/** Same rules in process memory: development and tests (per instance). */
export function createMemoryWakeGate(): WakeGate {
  const due = new Map<GatedJob, number>();
  const ran = new Map<GatedJob, number>();
  const gate: WakeGate = {
    async schedule(job, dueAt) {
      const current = due.get(job);
      if (current === undefined || dueAt.getTime() < current) due.set(job, dueAt.getTime());
    },
    async shouldRun(job, now) {
      const dueAt = due.get(job);
      const ranAt = ran.get(job);
      const marker = dueAt === undefined ? null : String(dueAt);
      const floorPassed = floorDue(ranAt ?? null, now.getTime());
      const workDue = dueAt !== undefined && dueAt <= now.getTime();
      if (!floorPassed && !workDue) return { run: false, marker };
      ran.set(job, now.getTime());
      return { run: true, marker };
    },
    async settle(job, marker, nextDue) {
      if (marker !== null && String(due.get(job)) === marker) due.delete(job);
      if (nextDue) await gate.schedule(job, nextDue);
    },
  };
  return gate;
}

/** Always runs: `scripts/jobs-run.ts` and the job tests, which must never be gated. */
export function createNoopWakeGate(): WakeGate {
  return {
    async schedule() {},
    async shouldRun() {
      return { run: true, marker: null };
    },
    async settle() {},
  };
}

let gate: WakeGate | undefined;

/**
 * Upstash when it's configured, process memory otherwise. Unlike `getRateLimiter` this never
 * throws in production: no Redis here means "always run", which is the safe direction.
 */
export function getWakeGate(): WakeGate {
  if (gate) return gate;
  // Read only the two Redis variables, not getServerEnv(): that validates the whole server config
  // (DATABASE_URL included) and throws, which broke payment starts wherever it isn't set, CI tests included.
  const url = process.env.UPSTASH_REDIS_REST_URL || undefined;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || undefined;
  if (url && token) {
    gate = createUpstashWakeGate(new Redis({ url, token }));
  } else {
    if (process.env.NODE_ENV === "production") console.warn("[jobs] no Redis: every scheduled run will query Postgres");
    gate = createMemoryWakeGate();
  }
  return gate;
}

/**
 * A new message becomes alertable after `ALERT_DELAY_MIN`. Called by the send and inquiry actions;
 * failures are swallowed inside the gate, so this never affects the send.
 */
export async function scheduleMessageAlertWake(now: Date, wakeGate: WakeGate = getWakeGate()): Promise<void> {
  await wakeGate.schedule("notifications", new Date(now.getTime() + ALERT_DELAY_MIN * MINUTE_MS));
}

/**
 * How soon a fresh payment could need checking: the earliest of the job's own thresholds
 * (`STK_SETTLE_AFTER_MS`). Those live in `payment-checks.ts`, which imports the M-Pesa and card
 * settle paths, so the producers use this instead of closing an import cycle. Arming the gate
 * earlier than strictly needed is always safe — the job re-settles from the database.
 */
export const PAYMENT_CHECK_WAKE_MS = 2 * MINUTE_MS;

/** A new pending payment needs checking from `now + PAYMENT_CHECK_WAKE_MS` onward. */
export async function schedulePaymentCheckWake(now: Date, wakeGate?: WakeGate): Promise<void> {
  const gateToUse = wakeGate ?? getWakeGate();
  await gateToUse.schedule("payment-checks", new Date(now.getTime() + PAYMENT_CHECK_WAKE_MS));
}
