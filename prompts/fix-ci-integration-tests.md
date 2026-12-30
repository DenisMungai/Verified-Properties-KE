# Fix CI: bring four integration test files up to date

## Goal

CI on `main` has been red since `356a968d` (2026-12-24, "Remove Daraja; collect payments through
Paystack only"). Every run since then fails at `npm test`: 15 integration tests fail and `npm run
build` is skipped. Typecheck, lint, migrations and the schema/migration diff all pass.

All 15 failures are in test code that two commits didn't fully update. The app code under test
behaves as designed. This slice changes test files only, so CI goes green again and runs the build
step.

Last checked run: `52711700786` on `592a099d` (15 failed, 853 passed, 868 total).

## References read

- `AGENTS.md` (workflow, checks in section 9, Paystack-only payments, email skipped).
- `prompts/remove-daraja-paystack-only.md`: the change that turned M-Pesa STK helpers in tests into
  card helpers.
- `prompts/reminder-email-attempt-guard.md`: the change that added `JobDeps.emailReady` and
  `EmailGate`.
- `.github/workflows/ci.yml`: CI sets `TEST_DATABASE_URL` against a Postgres 16 service, so
  `npm test` runs the `*.integration.test.ts` files there. Locally they are skipped.
- GitHub Actions logs for runs `51547748039` (`356a968d`, 3 failures), `51751057456` (`b8643f69`,
  15 failures) and `52711700786` (`592a099d`, 15 failures).

## Existing code inspected

- `src/lib/jobs/types.ts:37`: `emailReady: boolean` is required on `JobDeps`.
- `src/lib/jobs/claimed-send.ts` `EmailGate`: when `ready` is false (including `undefined`), the gate
  claims nothing and sends nothing.
- `src/lib/jobs/notifications.ts:124`: `runNotifications` builds
  `new EmailGate("notifications", deps.emailReady)`. While the gate is closed, the wake gate is held
  for `EMAIL_UNAVAILABLE_WAKE_MIN`.
- `src/lib/jobs/jobs.integration.test.ts:94` and `src/lib/verification/lifecycle.integration.test.ts:93`
  already set `emailReady: true`. These are the pattern to follow.
- `src/lib/notifications/notifications.integration.test.ts:63-81`: its `deps` has no `emailReady`
  and is cast `as unknown as JobDeps`, so `tsc` never flagged the missing field.
- `src/lib/billing/billing-ui.integration.test.ts`:
  - `pay()` (line 142) moves the clock forward by `CARD_CANCEL_BLOCK_MINUTES * 60_000 + 60_000`
    (16 min) after settling. Before 2026-12-24 it moved 2 min, past the old 90 s STK guard.
  - The S16 test (lines 190-224) builds `jobDeps` without `emailReady` (line 208), using the same
    cast.
  - The "stacks a renewal" test (line 183) expects `Paid with: M-Pesa UIR`.
- `src/test/fake-card-gateway.ts:5,44-47`: the fake Paystack verify result is a card payment on
  `Visa •••• 4081` by default. Line 363 of the same billing-ui file already expects that string.
- `src/db/queries/notification-deliveries.ts:18,49`: the retry backoff is measured from
  `updated_at`, which is written from the caller's (test) clock. A failed receipt is due for retry
  `RETRY_BACKOFF_MIN` (10) minutes after the failure.
- `src/lib/billing/invoice-rules.ts:18-25` `paymentInProgress`: a pending card payment blocks
  cancelling for `CARD_CANCEL_BLOCK_MINUTES` (15) minutes.
- `src/lib/billing/invoice-actions.integration.test.ts:25`:
  `PAST_CARD_GUARD = (CARD_CANCEL_BLOCK_MINUTES + 1) * 60 * 1000` (16 min). Before 2026-12-24 the
  "blocks cancelling" test moved past the 90 s STK guard (`PAST_STK_GUARD`), which kept it inside
  the card block.

## Decisions

1. **Only test files change.** Each failure is a stale fixture, a stale expectation or a clock jump
   carried over by find-and-replace. No app behaviour changes.
2. **`emailReady: true` goes on the two fixtures that lack it.** This matches the other integration
   suites. The `as unknown as JobDeps` casts stay: replacing them is a wider refactor that this
   slice doesn't need.
3. **The S16 fix stays inside the S16 test.** `pay()` is shared by 14 tests, and 11 of them pass
   with the current 16-minute jump. Changing `pay()` would touch tests that can't be run locally
   right now. Instead, the S16 test records the clock before `pay()` (when the receipt fails) and
   resets it to 5 minutes after the failure. That puts it inside the 10-minute backoff for the
   "not before the backoff" check, and the existing `+ 11 min` step lands past it.
4. **The receipt expectation uses the fake gateway's real output, `Paid with: Visa •••• 4081`.**
   This matches line 363 of the same file. No M-Pesa (`mobile_money`) fake is added: that would be
   new test scope.
5. **"Blocks cancelling during a recent card checkout" checks inside the block, then past it.** The
   test moves the clock 1 minute and expects `in_progress`, then moves it `CARD_CANCEL_BLOCK_MINUTES`
   more (16 minutes in total, at least the 15-minute block) and expects `ok: true`.
6. **Local runs can only cover typecheck, lint and unit tests.** No local Postgres is available, and
   the Neon test branch is over its quota until the 2027-01-01 reset. The integration fixes are
   proven by the CI run on the pushed commit.

## Files likely to change

- `src/lib/notifications/notifications.integration.test.ts`
- `src/lib/billing/billing-ui.integration.test.ts`
- `src/lib/billing/invoice-actions.integration.test.ts`

Nothing else. The working tree's existing uncommitted changes (`docs/OPERATIONS.md`,
`prompts/neon-dev-test-own-project.md`) belong to other work. Leave them out of this slice's diff
and commit.

## Implementation requirements

1. `notifications.integration.test.ts`: add `emailReady: true,` to the `deps` object in
   `beforeEach` (lines 63-81), next to `appUrl`.
2. `billing-ui.integration.test.ts`, S16 test:
   - Before `await pay(userId, "t_ui_starter", 1000)`, add `const failedAt = clock;` with a short
     comment: the receipt fails at this instant, and `pay()` then jumps 16 minutes, past the
     10-minute retry backoff.
   - Straight after `pay()`, set `clock = new Date(failedAt.getTime() + 5 * 60_000);`.
   - Add `emailReady: true` to the `jobDeps` literal on line 208.
   - Leave the remaining assertions and the `+ 11 * 60_000` step as they are.
3. `billing-ui.integration.test.ts`, "stacks a renewal" test: change
   `"Paid with: M-Pesa UIR"` to `"Paid with: Visa •••• 4081"`.
4. `invoice-actions.integration.test.ts`, "blocks cancelling during a recent card checkout": replace
   `advance(PAST_CARD_GUARD);` before the `in_progress` assertion with `advance(60_000);`. Keep the
   following `advance(CARD_CANCEL_BLOCK_MINUTES * 60 * 1000)` and `ok: true` assertion as they are.
5. No other edits. Don't rename `mpesaPaid` (line 452) or other leftover M-Pesa names in this slice.

## Security requirements

- Test-only change. No secrets, environment variables, routes or app logic are touched.
- Test fixtures keep using placeholder addresses (`*.test`, `app.example`). No real personal data.

## Acceptance criteria

- `npm run typecheck`, `npm run lint` and `npm test` pass locally. Integration files are skipped
  locally because `TEST_DATABASE_URL` is not exported.
- The pushed commit's CI run passes `npm test` with 0 failed tests (868 run), then passes
  `npm run build`, so the whole `check` job is green.
- `git diff --stat` for the commit lists only the three test files.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build` is not needed locally: no route, config or server module changes. CI runs it.
- `npm run test:integration` cannot run until the Neon allowance resets (2027-01-01) or a local
  Postgres exists. CI covers it.

## Manual test steps after implementation

1. Commit only the three test files on `main`, without the unrelated uncommitted changes, and push
   once the owner asks for it.
2. Open GitHub, then **Actions**, then **CI**, then the run for the new commit. Confirm that
   **Run npm test** reports `Tests  0 failed` and that **Run npm run build** runs and passes.
3. Optional, after 2027-01-01: run `npm run test:integration` locally against the Neon test branch
   and confirm the same three files pass:
   `billing-ui.integration.test.ts`, `invoice-actions.integration.test.ts`,
   `notifications.integration.test.ts`.
