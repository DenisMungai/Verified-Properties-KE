# Redis wake gate for polling jobs

## Goal

Stop the QStash job schedules from holding the Neon compute awake 24/7, while keeping
new-message alert latency at ≤5 minutes.

Today `vpk-notifications` runs `*/5 * * * *` and every run writes to Postgres
unconditionally (`runJob` → `startJobRun`/`finishJobRun`), so the compute never gets the
5 clear minutes of idleness that Neon's scale-to-zero needs. Measured on the production
branch for the December billing period: `active_time` 389.7 h against 390.7 h of wall
clock — **99.7% uptime**, 97.4 of the Free plan's 100 CU-hours per project per month,
exhausted around day 16.7 of every month.

The fix is a Redis-backed gate, consulted **before** any Postgres work, that lets a
scheduled run return immediately when there is provably nothing due. Producers (sending a
message, starting a payment, scheduling a delivery retry) record *when* work becomes due;
the cron only wakes Postgres at or after that time. A periodic floor guarantees that a
lost or missed marker delays work rather than losing it.

## References read

- `AGENTS.md` §4 (stack: Upstash Redis already present), §5 (layers), §8 (security),
  §9 (commands and checks), §10 (code standards)
- `prompts/s9-jobs.md` — job runner, QStash signature, batching, run recording
- Neon docs: [plans](https://neon.com/docs/introduction/plans) (Free = 100 CU-hours per
  project per month; scale to zero after 5 min, not configurable on Free),
  [scale to zero](https://neon.com/docs/guides/scale-to-zero-guide)

## Existing code inspected

| File | What it tells us |
|---|---|
| `src/lib/jobs/registry.ts:34,44` | `runJob` writes a `job_runs` row on **every** run, before the job body. Any gate must sit above `runJob`. |
| `src/lib/jobs/handle-request.ts` | Signature is verified before `deps()` is called. Correct place for the gate: after signature check, before `runJob`. |
| `src/lib/jobs/schedules.ts` | `notifications` `*/5`, `payment-checks` `*/15`; `JOB_INTERVAL_MS` drives the admin "Overdue" flag. |
| `src/lib/jobs/notifications.ts` | Work comes from `dueMessageAlerts` (unread streaks) and `retryableDeliveries`. |
| `src/lib/notifications/constants.ts` | `ALERT_DELAY_MIN` 5, `retryBackoffMs` ≈ 10 then 20 min, `STUCK_PENDING_MIN` 15. Work becomes due in the **future**, so the marker must be a timestamp, not a boolean. |
| `src/lib/jobs/payment-checks.ts` | Work comes from unsettled STK and pending card payments, i.e. from checkout. |
| `src/db/queries/messaging.ts:75` (`appendMessage`) | Single choke point for message creation — called by both `messaging.ts:122` and `inquiries.ts:75`. |
| `src/lib/mpesa/start-payment.ts:58`, `src/lib/card/start-card-payment.ts:33` | The two payment producers. |
| `src/lib/rate-limit.ts` | The Upstash client pattern to copy: lazy singleton, `vpk:` prefix, memory fallback outside production, fail-open on provider error, injectable for tests. |
| `src/app/api/jobs/[job]/route.ts` | Calls `invalidatePublicListings()` when `response.ok`; a gated skip must not invalidate. |
| `scripts/jobs-run.ts` | Calls `runJob` directly, not `handleJobRequest` — so `npm run jobs:run` stays ungated for free. |
| `src/lib/jobs/admin-view.ts:36` | `isOverdue` = no finished run within 2× `JOB_INTERVAL_MS`. Gating will make `notifications` look permanently overdue unless its interval is updated. |

## Decisions and assumptions

1. **Gate two jobs: `notifications` and `payment-checks`.** Gating only `notifications`
   leaves `payment-checks` (`*/15`) pinning ~37% uptime ≈ 67 CU-hours/month — under the
   cap but with no headroom. Both are the same shape (poll for rows a user action
   created), so one mechanism covers both. *If the owner wants this narrower, drop
   `payment-checks` from `GATED_JOBS` and ship the rest unchanged.*
2. **Hourly and daily jobs are left alone.** `grace-expiry` (:05) and `plan-changes` (:10)
   fall inside one wake window because the 5-minute gap between them is already under the
   idle timeout, so splitting or aligning them saves nothing. The five daily jobs cost
   ~2% uptime between them.
3. **The marker is a due timestamp, not a flag**, because a message sent now only becomes
   alertable in `ALERT_DELAY_MIN`, and a failed delivery retries after a backoff.
4. **Fail open to correctness, not to cost.** Redis unconfigured, unreachable, or
   inconclusive ⇒ run against Postgres. A Redis outage costs CU-hours; it never drops a
   notification.
5. **A floor run every `WAKE_FLOOR_MIN` (60) minutes regardless of Redis.** This is the
   safety net: a marker lost to eviction, an outage, or a producer nobody hooked up makes
   work *late by at most an hour*, never lost. It is what makes decision 7 acceptable.
6. **A gated skip returns HTTP 200** with `{ job, status: "skipped", reason: "not_due" }`
   and header `x-vpk-job-gate: skipped`, so QStash does not retry and the route can skip
   cache invalidation.
7. **Producer coverage is best-effort, not exhaustive**, because the floor bounds the
   damage. Hook the three known producers; do not refactor unrelated call sites hunting
   for more.
8. **No schema change, no migration.** All new state lives in Redis.
9. Keys hold job names and epoch milliseconds only — no user ids, emails or phones — so
   the `rateLimitKey` hashing rule does not apply here.

## Files likely to change

**New**
- `src/lib/jobs/wake.ts` — the gate (server-only)
- `src/lib/jobs/wake.test.ts` — unit tests against an in-memory gate

**Changed**
- `src/lib/jobs/handle-request.ts` — consult the gate after signature check, before `runJob`
- `src/app/api/jobs/[job]/route.ts` — don't invalidate the public-listing cache on a gated skip
- `src/lib/jobs/schedules.ts` — `JOB_INTERVAL_MS` for gated jobs becomes `WAKE_FLOOR_MIN`
- `src/lib/jobs/notifications.ts` — settle the marker with the next due time after a run
- `src/lib/jobs/payment-checks.ts` — same
- `src/db/queries/messaging.ts` (`appendMessage`) — schedule `now + ALERT_DELAY_MIN`
- `src/lib/mpesa/start-payment.ts`, `src/lib/card/start-card-payment.ts` — schedule `now + STK_SETTLE_AFTER_MS` / `CARD_VERIFY_AFTER_MS`
- `src/db/queries/notification-deliveries.ts` (`finishDelivery`) — on a failure that will retry, schedule `now + retryBackoffMs(attempts)`
- `src/lib/jobs/types.ts` — add the gate to `JobDeps`
- `src/lib/jobs/app-deps.ts` — build the real gate
- `src/lib/jobs/jobs.test.ts` — inject a no-op gate so existing tests are unaffected
- `.env.example` — note that `UPSTASH_REDIS_REST_*` now also drives the job wake gate

## Implementation requirements

### `src/lib/jobs/wake.ts`

```ts
export const GATED_JOBS = ["notifications", "payment-checks"] as const;
export type GatedJob = (typeof GATED_JOBS)[number];

/** A run happens at least this often even with no marker, so lost markers delay work, never lose it. */
export const WAKE_FLOOR_MIN = 60;

export interface WakeGate {
  /** Work for `job` may exist from `dueAt`. Keeps the earliest pending time. */
  schedule(job: GatedJob, dueAt: Date): Promise<void>;
  /** Read the marker and decide; records the run when it returns `run: true`. */
  shouldRun(job: GatedJob, now: Date): Promise<{ run: boolean; marker: string | null }>;
  /** After a Postgres run: `nextDue` null clears the marker, a date re-arms it. */
  settle(job: GatedJob, marker: string | null, nextDue: Date | null): Promise<void>;
}
```

- `isGatedJob(name: string): name is GatedJob` for the narrowing in `handle-request`.
- Keys: `vpk:wake:due:<job>` and `vpk:wake:ran:<job>`. Both get a 7-day TTL so nothing
  stale survives indefinitely.
- `shouldRun` reads both keys in one pipeline, then returns `run: true` when **any** of:
  Redis is unavailable or unconfigured; `now - ran >= WAKE_FLOOR_MIN`; `ran` is absent;
  `due` exists and `due <= now`. On `true` it sets `ran = now`. It returns the `due` value
  it read as `marker`, so `settle` can detect a producer that wrote during the run.
- `schedule` is "set if earlier or absent", via `EVAL`:
  ```lua
  local cur = redis.call('GET', KEYS[1])
  if not cur or tonumber(ARGV[1]) < tonumber(cur) then
    redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
  end
  ```
- `settle(job, marker, nextDue)` must not discard a producer's write that landed mid-run:
  compare-and-delete against `marker` first (`EVAL`: delete only if `GET` still equals
  `marker`), then, when `nextDue` is given, `schedule(job, nextDue)`.
- `createMemoryWakeGate()` for development and tests, mirroring `createMemoryLimiter`.
- `createNoopWakeGate()` that always returns `run: true` — used by existing job tests and
  by `scripts/jobs-run.ts` if it ever needs one.
- `getWakeGate()`: Upstash when both env vars are set, memory otherwise. **Unlike
  `getRateLimiter`, it must not throw in production** — a missing Redis config here means
  "always run", which is the safe direction.
- Every Redis call is wrapped so a provider error logs via `errorName` and resolves to the
  run-anyway answer. Never let the gate throw into the job route.

### `handle-request.ts`

After the signature check and before `runJob`:

```ts
if (isGatedJob(name)) {
  const { run, marker } = await gate.shouldRun(name, now);
  if (!run) {
    console.info(`[jobs] ${name} skipped: nothing due`);
    return Response.json({ job: name, status: "skipped", reason: "not_due" }, {
      status: 200,
      headers: { "x-vpk-job-gate": "skipped" },
    });
  }
  // marker travels into the job via deps so `settle` can compare-and-delete
}
```

Thread `marker` through `JobDeps` (e.g. `wake?: { gate: WakeGate; marker: string | null }`)
so the two gated jobs can settle. Keep `handleJobRequest`'s existing parameter shape and
add the gate alongside `keys` and `deps`; default it to `getWakeGate()` so tests can
inject.

### The two gated jobs

At the end of a successful run, compute the earliest future due time still known and call
`settle`:

- `notifications` — the earliest of: the next unread streak that becomes eligible
  (`lastMessageAt + ALERT_DELAY_MIN`), the next `retryableDeliveries` backoff, and
  `STUCK_PENDING_MIN` if any `pending` row exists. Null when all three are empty.
- `payment-checks` — the earliest of: the next unsettled STK payment reaching
  `STK_SETTLE_AFTER_MS` / `STK_NO_CALLBACK_AFTER_MS`, and the next pending card payment
  reaching `CARD_VERIFY_AFTER_MS`. Null when there are no open payments.

Add the small read-only queries these need to the existing query modules
(`src/db/queries/message-alerts.ts`, `notification-deliveries.ts`, `jobs.ts`) — a `min()`
over the same predicates the job already filters on. They run inside the same wake, so
they cost nothing extra.

If a batch limit truncated the run (more rows were available than the batch size), settle
with `now` so the next tick picks the rest up immediately.

### `schedules.ts`

```ts
notifications: WAKE_FLOOR_MIN * MINUTE,      // was 5 * MINUTE
"payment-checks": WAKE_FLOOR_MIN * MINUTE,   // was 15 * MINUTE
```

Leave `JOB_SCHEDULES` crons untouched — the cron keeps firing every 5 minutes, which is
what preserves the ≤5 minute latency. Only the admin page's overdue threshold changes.
Add a comment saying why the two differ now.

## Security requirements

- The gate is consulted **only after** `verifyQstashSignature` passes. An unsigned or
  wrongly signed request must still get 401 and must not touch Redis.
- `src/lib/jobs/wake.ts` is `server-only`. No new `NEXT_PUBLIC_*` variable; no new secret.
- Redis values are job names and epoch milliseconds. No user id, email, phone, receipt or
  conversation id goes into a key or value (`AGENTS.md` §8, structured logs).
- Skip logs carry the job name and nothing else.
- A gated skip returns no information about pending work beyond `status: "skipped"`.
- The gate never widens what a job may do: it can only prevent a run, never start one.

## Acceptance criteria

1. A `notifications` tick with nothing due returns 200 `status: "skipped"` and opens **no
   Postgres connection** — no `job_runs` row is written.
2. Sending a message causes the next tick at or after `ALERT_DELAY_MIN` to run for real,
   so alert latency stays ≤5 minutes beyond the existing delay.
3. Starting an STK or card payment causes `payment-checks` to run at its existing
   thresholds, unchanged from today's behaviour.
4. A failed delivery with attempts remaining re-arms the marker at its backoff, so the
   retry still happens ~10 then ~20 minutes later.
5. With Redis unconfigured, unreachable, or returning an error, every tick runs against
   Postgres — behaviour identical to today.
6. No run is ever skipped more than `WAKE_FLOOR_MIN` in a row: an hour of consecutive
   skips is followed by a real run.
7. A gated skip does not call `invalidatePublicListings()`.
8. The admin Jobs page does not show `notifications` or `payment-checks` as "Overdue"
   while they are idle-but-healthy.
9. `npm run jobs:run notifications` still runs against Postgres, ungated.
10. QStash never retries a gated skip (200, not 5xx).
11. Expected effect, to verify over the following days: compute uptime drops from ~100% to
    roughly 20–30% (~36–55 CU-hours/month against the 100 CU-hour allowance), leaving the
    project inside the Free plan with real headroom.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run test:integration` (new queries touch the DB; needs `TEST_DATABASE_URL`)
- `npm run build` (route handler and server modules changed)

## Manual test steps

Run `npm run dev` in one terminal and watch its output throughout.

1. **Gate skips when idle.** With `UPSTASH_REDIS_REST_*` set in `.env.local`, clear the
   marker, then POST a correctly signed `notifications` request (or temporarily point a
   QStash schedule at a tunnel). Expect `200 {"status":"skipped","reason":"not_due"}`,
   header `x-vpk-job-gate: skipped`, and a `[jobs] notifications skipped: nothing due`
   log. Confirm in Neon → Monitoring that no query arrived.
2. **Producer arms the gate.** Send a message between two test accounts
   (`prompts`-era throwaway logins on the dev branch). Check Redis:
   `vpk:wake:due:notifications` should hold roughly `now + 5 min`.
3. **Due work runs.** Wait past that time and fire the tick again. Expect a normal
   `{"status":"ok"}` summary, a `job_runs` row, and the alert email in the dev terminal.
4. **Marker clears.** Fire the tick once more with nothing left. Expect `skipped` and
   `vpk:wake:due:notifications` gone.
5. **Floor.** Set `vpk:wake:ran:notifications` to 61 minutes ago with no due key. The next
   tick must run for real despite nothing being due.
6. **Fail open.** Unset `UPSTASH_REDIS_REST_URL` and restart. Every tick must run against
   Postgres, exactly as before this change.
7. **Ungated local run.** `npm run jobs:run notifications` — runs regardless of the gate.
8. **Admin page.** Open `/admin/jobs` after a stretch of skips and confirm neither gated
   job is flagged "Overdue".
9. **Production, after deploy.** In the Neon Console, watch the `production` compute on
   the Branches page: it should begin reporting `idle` between wakes rather than staying
   `active`. Re-check `active_time` the next day — it should be well under 24 h/day.

## Out of scope

- Changing the Neon plan, region, or host.
- Changing any cron expression in `JOB_SCHEDULES`.
- Gating the hourly or daily jobs.
- Any schema change or migration.
- The identical 24/7 compute on the separate **Kijani House** Neon project — same cause,
  different codebase, to be handled on its own.
