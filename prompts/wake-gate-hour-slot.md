# Wake gate: pin the hourly floor run to the top of the hour

## Goal

Stop the two gated polling jobs (`notifications`, `payment-checks`) from opening a second Neon wake
window at :30 in about half of all hours. Each extra window keeps the compute up for Neon's 5-minute
idle timeout, about 5.5 minutes, so up to **~2.2 hours a day (~16 CU-hours a month)** is spent for
nothing. The Free plan allows 100 CU-hours a month (400 active hours at 0.25 CU), which ran out on
2026-12-21. The fix must not delay any business rule.

**Why it happens.** Both jobs tick at :00 and :30 (`*/30`), and the 2026-12-25 cron alignment puts
every other job that opens a connection on :00 or :02, so :00 is already a wake window every hour.
The gate's floor rule (`src/lib/jobs/wake.ts`, `shouldRun`) runs a gated job when exactly
`WAKE_FLOOR_MIN` (60) minutes have passed since its last recorded run:

```ts
const floorPassed = ranAt === null || now.getTime() - ranAt >= WAKE_FLOOR_MIN * MINUTE_MS;
```

`now` is the wall clock when the request arrives (`jobDeps.now()` in `handle-request.ts`), and the
recorded run time is that same arrival time. QStash delivery lands a few hundred milliseconds to a few
seconds after the cron minute, and it varies. So an hour after a run that arrived at 06:00:02.4, the
07:00 tick arriving at 07:00:01.9 has seen 59 min 59.5 s, under 60. The gate declines it, and the
floor run happens at 07:30 instead, in a window of its own. Because the comparison is strict, this
fails about half the time.

A second way into the same state: a run triggered by real work (a due marker) at :30 records
`ranAt = :30`. From then on the next :00 tick is only 30 minutes later, so the floor keeps landing
on :30 every hour until a jitter or another work run happens to move it back.

## References read

- `AGENTS.md` §2 (workflow), §5 (layers), §8 (security), §9 (checks), §10 (code standards)
- `prompts/jobs-redis-wake-gate.md`: the gate's contract (fail-open, floor, markers, settle)
- `prompts/free-tier-hosting.md` part B: why the crons were widened
- `docs/OPERATIONS.md` "Free-tier ceilings" (Expected active hours) and §1 "Monitors and alerts"
- Neon project `falling-sky-58396938`, read on 2026-12-29: December period 440 active hours /
  110.2 CU-hours; compute `ep-summer-morning-b9otl4v9` suspended since 2026-12-21 05:18 UTC

## Existing code inspected

| File | What it tells us |
| --- | --- |
| `src/lib/jobs/wake.ts:99-123` | Upstash `shouldRun`: `floorPassed` is the strict elapsed-time check above; `ranKey` is set to `now` whenever the answer is run. |
| `src/lib/jobs/wake.ts:144-153` | The memory gate repeats the same rule. Both copies must change together. |
| `src/lib/jobs/handle-request.ts:46-50` | `shouldRun(name, jobDeps.now())`, so `now` is the arrival time, after signature verification. |
| `src/lib/jobs/schedules.ts` | Gated pair `*/30`; `grace-expiry` `0 * * * *`, `plan-changes` `2 * * * *`; daily jobs at :00/:02. `JOB_INTERVAL_MS` gives the gated jobs `WAKE_FLOOR_MIN` minutes. |
| `src/lib/jobs/admin-view.ts`, `src/lib/monitoring/rules.ts` | "Overdue" = no finished run within 2× `JOB_INTERVAL_MS` = 2 hours for the gated jobs. |
| `src/lib/jobs/wake.test.ts` | `T0` is 06:00:00Z (on the hour); the floor test asserts no run at `at(59)` and a run at `at(60)`. |
| `src/lib/notifications/notifications.integration.test.ts:60` | Gate clock starts at 08:00:00Z and only moves a few minutes, so a floor change doesn't touch it. |

## Decisions and assumptions

1. **The floor becomes "once per clock slot", not "60 minutes since the last run".** Slots are
   `WAKE_FLOOR_MIN` long and aligned to the Unix epoch, which for 60 minutes means UTC clock hours.
   Nairobi is a whole number of hours from UTC, so slots line up with every cron in `schedules.ts`.
   A gated job gets a floor run when it hasn't run since its current slot began. The first tick of
   the hour (:00) qualifies, the :30 tick in the same hour doesn't, and if the :00 tick never
   arrives, the :30 tick picks it up.
2. **Slack of `FLOOR_SLACK_MIN = 5` minutes on both sides of the slot boundary**, so jitter can't
   push a tick into the wrong slot. `slotStart = floor((now + slack) / slot) * slot`, then
   `floorPassed = ranAt === null || ranAt < slotStart - slack`.
   - A tick arriving up to 5 minutes **early** (07:59:59) still counts as the 07:00–08:00 slot's
     run.
   - A run recorded up to 5 minutes **after** the boundary (07:00:20, or a QStash retry at 07:03)
     still counts as the run for that slot.
   - 5 is well under the 30-minute tick spacing, so a :30 tick can never be mistaken for the next
     slot's :00, and well over any QStash delivery jitter seen. Add a module-level check that slack
     is positive and under half of `WAKE_FLOOR_MIN`.
3. **Work-triggered runs stay exactly as today.** A due marker still runs the job on the first tick
   at or after its due time. The only change is that a work run at :30 no longer moves the floor
   to :30 for later hours.
4. **The promises still hold.** Lost markers make work late by at most about an hour: the gap
   between floor runs is now one slot (60 minutes, ± jitter), or 90 minutes if QStash drops a :00
   tick. That's under the 2-hour overdue threshold, so `JOB_INTERVAL_MS` and the ops `jobs_overdue`
   check need no change. Fail-open on Redis errors is untouched.
5. **No cron, schedule, Redis key or schema change.** The `ran` key keeps the same name and meaning
   (millisecond timestamp of the last run), so a value written by the old code reads correctly with
   the new rule. No `npm run jobs:schedule` re-push is needed.
6. **Shared decision function.** The rule is currently duplicated in the Upstash and memory gates.
   Extract one pure exported function, `floorDue(ranAt: number | null, now: number): boolean`, and
   call it from both, so the unit tests pin the exact production rule.
7. **Expected saving:** most of the ~12 :30 windows a day disappear. That's ~1.1 h/day on average
   (up to ~2.2 h on bad days), or ~8–16 CU-hours a month. The background estimate drops from
   ~6.3 to ~5.2 h/day. Real traffic (messages, payments) can still wake the compute at :30. That
   cost is real and stays.

## Files likely to change

- `src/lib/jobs/wake.ts`: `FLOOR_SLACK_MIN`, `floorDue`, both gates call it, doc comment updated
- `src/lib/jobs/wake.test.ts`: floor tests rewritten for slots and jitter; `floorDue` table tests
- `src/lib/jobs/schedules.ts`: comment only (the floor lands on :00, not "on :00 or :30")
- `docs/OPERATIONS.md`: "Expected active hours" paragraph (it still describes the old
  :00/:15/:30/:45 grid and :05/:10 hourly jobs), plus the figure in "Monitors and alerts" if it
  repeats it

## Implementation requirements

### `src/lib/jobs/wake.ts`

- `export const FLOOR_SLACK_MIN = 5;` with a one-line reason (QStash jitter and retries; under half
  a tick spacing).
- `export function floorDue(ranAt: number | null, now: number): boolean`. Pure, no I/O:
  ```ts
  const slot = WAKE_FLOOR_MIN * MINUTE_MS;
  const slack = FLOOR_SLACK_MIN * MINUTE_MS;
  if (ranAt === null) return true;
  const slotStart = Math.floor((now + slack) / slot) * slot;
  return ranAt < slotStart - slack;
  ```
- Upstash `shouldRun`: `const floorPassed = floorDue(ranAt, now.getTime());`. Nothing else in the
  method changes (still sets `ranKey` to `now` on every run).
- Memory gate `shouldRun`: same call (`ranAt ?? null`).
- Update the header comment's floor bullet: "a floor run once per `WAKE_FLOOR_MIN` clock slot,
  pinned to the slot's first tick". Keep the existing fail-open wording.
- A guard that fails fast at module load if `FLOOR_SLACK_MIN <= 0 ||
  FLOOR_SLACK_MIN * 2 >= WAKE_FLOOR_MIN` (a thrown `Error` with a plain message is fine; the
  constants are compile-time).

### `src/lib/jobs/wake.test.ts`

Keep every existing test that isn't about the floor. Replace the floor test with:

- `floorDue` table, using `T0` = 06:00:00Z:
  - `null` → true
  - ran 06:00:02, now 06:30:01 → false (the :30 tick in the same slot)
  - ran 06:00:02, now 07:00:01 → true (**the jitter case: under 60 minutes elapsed, still runs**)
  - ran 06:00:02, now 06:59:58 → true (tick arriving early still belongs to the 07:00 slot)
  - ran 06:59:58 (early arrival recorded), now 07:30:00 → false (same slot already served)
  - ran 06:30:00 (a work run), now 07:00:01 → true (a work run at :30 doesn't move the floor)
  - ran 07:03:00 (late retry), now 07:30:00 → false
  - ran 06:00:00, now 06:54:00 → false (outside the slack, the slot hasn't turned)
- Gate behaviour with the memory gate: run at `T0`; skip at `at(30)`; run at `at(60)`; run at
  `at(60)` again on a fresh gate after a run at `at(0) + 2 s`, then ask at `at(60) + 1 s`
  (simulated jitter; the old code skipped this).
- A drift test: with no markers, feed ticks every 30 minutes with alternating ±3 s jitter for 48
  ticks. Every run lands on a :00 tick, and there are exactly 24 runs.
- A work run at `at(30)` via a due marker, then no marker: the next run is at `at(60)`, not
  `at(90)`.

### `src/lib/jobs/schedules.ts`

Comment only. In the alignment paragraph, say the gated pair's floor runs land on the :00 tick (the
slot's first tick), so only real work wakes the compute at :30.

### `docs/OPERATIONS.md`

Rewrite the "Expected active hours" paragraph for the live schedule. One window at :00 every hour
(about 7–8 min with `plan-changes` at :02); gated floor runs inside it; daily jobs inside it; the
UptimeRobot ops check (60 min) usually a window of its own (~2.2 h/day). Background ≈ 5.2 h/day
≈ 160 active hours ≈ 40 CU-hours a month, before user traffic and dev/test branch use, which count
against the same project allowance. Keep the "watch the consumption, don't trust the estimate"
sentence.

## Security requirements

- No change to signature verification order: the gate is still consulted only after a valid
  QStash signature.
- Fail-open on Redis errors is unchanged: unreadable means run.
- No new environment variables, Redis keys, logs or personal data.

## Acceptance criteria

- `floorDue` exists, is pure, and both gates use it. No other copy of the floor rule remains
  (grep `WAKE_FLOOR_MIN * MINUTE_MS` returns only `floorDue`).
- Every case in the `floorDue` table and the drift test passes. The jitter case (ran 06:00:02,
  now 07:00:01) returns **true**.
- Existing marker, settle and noop-gate tests pass unchanged.
- The notifications integration test still passes (it runs when `TEST_DATABASE_URL` is set).
- `JOB_INTERVAL_MS`, crons, Redis key names and the ops `jobs_overdue` rule are unchanged.
- After the Worker deploy, production `job_runs` rows for `notifications` and `payment-checks`
  start within the first few minutes of the hour (minute 00–05 UTC), except runs caused by real
  work.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run test:integration` (notifications gate tests against the Neon test branch). Note: this
  uses Neon compute on the same project allowance; run it once, not repeatedly.
- `npm run build` (server module changed)

## Manual test steps

1. Run the unit tests and read the `floorDue` table output: `npx vitest run src/lib/jobs/wake.test.ts`.
2. Deploy. Pushing to `main` only updates the Vercel copy, which nobody visits. The live site needs
   `npm run deploy:vinext`, run by hand, and **only after 2027-01-01**: until the Neon reset, the
   database is suspended and production can't be checked. Confirm the deploy by curling the apex:
   `curl -sI https://verifiedproperties.co.ke | grep -i x-vinext-build-id`.

   > **Note, 2026-12-30.** This step no longer holds. Pushes to `main` now build and deploy the
   > live Worker through Workers Builds (`docs/OPERATIONS.md`, "Deploys: Workers Builds"), so the
   > "only after 2027-01-01" hold cannot be kept by not deploying. This change was already live
   > by then: it was included in the manual `npm run deploy:vinext` deploys of 2026-12-30, made
   > before the trigger was fixed.
3. Wait at least 3 hours, then on the production branch run:
   ```sql
   select job, status, started_at
   from job_runs
   where job in ('notifications', 'payment-checks')
     and started_at > now() - interval '3 hours'
   order by started_at desc;
   ```
   Expect one row per job per hour, with `started_at` minutes 00–05 UTC. A row at :30 should match
   a real message or payment in that half hour.
4. In the Upstash console, QStash logs for `vpk-notifications` should show the :30 deliveries
   answered quickly (gated skip), with no new `job_runs` row.
5. Over the next days, compare Neon's `active_time_seconds` (project → Usage, or ask Claude to read
   it) against the ~5.2 h/day background estimate. The scheduled check on 2027-01-02 gives the
   first figure.

## Out of scope

- Changing crons, `WAKE_FLOOR_MIN`, `suspend_timeout_seconds` or the UptimeRobot interval.
- Caching public pages to cut bot-driven wake-ups (a separate measure if the January figures need
  it).
- Any change to how producers schedule markers.
