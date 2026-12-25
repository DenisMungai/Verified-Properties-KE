# Paystack webhook stall check

## Goal

Replace the `payment_callbacks` ops health check that was removed with Daraja on 2026-12-24 with a
Paystack-appropriate one, so a webhook outage or misconfiguration raises an alert instead of waiting
to be noticed by hand.

The check answers one question: **is Paystack's webhook reaching us for payments that actually
succeeded?** It becomes a fourth check on `/api/health/ops/<token>`, so a trip returns 503 and the
existing UptimeRobot monitor alerts. No new job, no new route, no schema change.

## References read

- `AGENTS.md` — §5 architecture (`src/lib/` pure domain logic, `src/db/queries/` reads), §6
  payments and webhooks rules, §8 security (structured logs carry no secrets or personal data),
  §9 commands, §10 code standards.
- `docs/OPERATIONS.md` — "Payment webhooks (no automated check)" (the outstanding note this
  closes), "Monitors and Neon's compute" (the ops monitor runs **every 60 minutes**, not every 5,
  to keep Neon's compute asleep), "Jobs overdue / failing" alert runbooks, the `OPS_HEALTH_TOKEN`
  and `PAYSTACK_SECRET_KEY` rotation rows.
- `prompts/remove-daraja-paystack-only.md` and commit `356a968d` — what the old check measured and
  why it was removed rather than repointed.
- Plan v2.0 §4 "Payment security" by way of the reconciliation job's header comment.

## Existing code inspected

- `src/lib/monitoring/rules.ts` — the pure rule set: `CheckName`, `OpsInputs`, `OpsResult`,
  `evaluateOps`, `DATABASE_DOWN`, `OpsDeps`, `runOpsChecks`, `opsBody`. The removed check's shape
  (`CALLBACK_WINDOW_MS`, `CALLBACK_GRACE_MS`, `CALLBACK_MIN_PUSHES`, `CALLBACK_MISSING_SHARE`,
  `callbacksStalled`, `PushStats`) is in `git show 356a968d -- src/lib/monitoring/rules.ts`.
- `src/db/queries/ops-health.ts` — `pingDatabase`, `readJobHealth`; the deleted `readPushStats`
  is the template for the new read (one statement, counts only).
- `src/app/api/health/ops/[token]/route.ts` — token check, `withTimeout(..., 8_000)`,
  `runOpsChecks({ readJobs })`, `opsBody`. Its doc comment still says "M-Pesa callbacks".
- `src/lib/card/webhook.ts` — records `card_webhook` (with `paymentId` when the reference matches)
  **after** the signature over raw bytes and **after** the IP allowlist; records
  `callback_rejected` with `payload.route = "card-webhook"`, `payload.reason = "ip_not_allowed"`
  for an allowlist refusal. A bad signature records nothing and returns 401.
- `src/lib/card/settle-card.ts` — `settleCardPayment(deps, paymentId, source)` where source is
  `"return" | "webhook" | "poll" | "job"`; records `card_verify`; confirms only when Paystack's
  Verify says `success`.
- `src/lib/jobs/payment-checks.ts` — the backstop that confirms a payment whose webhook never
  arrived (`CARD_VERIFY_AFTER_MS` 15 min, every 30 min behind the wake gate).
- `src/db/schema.ts` — `payments` (`method`, `status`, `confirmed_at`, indexes
  `payments_invoice_idx`, `payments_phone_idx`), `payment_events` (append-only; index
  `payment_events_payment_idx` on `(payment_id, created_at)`).
- Tests that must follow: `src/lib/monitoring/rules.test.ts`,
  `src/app/api/health/health-routes.test.ts` (mocks `@/db/queries/ops-health`),
  `src/db/queries/ops-health.integration.test.ts` (fixtures already insert a plan, user,
  subscription and invoice in `beforeEach`).

## Decisions and assumptions

1. **The signal is confirmation without a webhook, not checkout without a webhook.** The old check
   counted STK *pushes* with no callback; the Paystack analogue of a push is a hosted-checkout
   initiation, and a payer who abandons the page produces no webhook at all, so that count is
   ordinary traffic. A payment that **Verify confirmed as successful** but that has no
   `card_webhook` event is unambiguous: the money moved, so Paystack had something to tell us and
   it did not arrive. Abandonment cannot trip it, because an abandoned checkout never confirms.
2. **A refused webhook trips the check on its own.** The IP allowlist is applied *after* the
   signature passes, so a `callback_rejected` row for `route = "card-webhook"` is a body Paystack
   genuinely signed and we refused. There is no false-positive path (forging it needs the secret
   key), and the allowlist is static, so one refusal means all of them are being refused. One is
   enough to fail the check.
3. **Thresholds are the removed check's, renamed.** `WEBHOOK_WINDOW_MS` 120 min, `WEBHOOK_GRACE_MS`
   15 min, `WEBHOOK_MIN_CONFIRMED` 2, `WEBHOOK_MISSING_SHARE` 0.5. The owner's monitor is already
   tuned to that behaviour, and the grace absorbs the ordinary race where the payer's return page
   confirms the payment seconds before the webhook lands. 15 min also matches
   `CARD_VERIFY_AFTER_MS`, so a payment the job had to rescue is judged no earlier than the job
   could have rescued it.
4. **Ops health check, not a reconciliation check** — owner's decision, 2026-12-25. A stalled
   webhook is an operational fault to fix now, not a figure to read in the morning.
5. **A failing check puts its three counts in the response body**, under `webhooks`, and only when
   it fails. Counts are not ids and not personal data, the route is behind `OPS_HEALTH_TOKEN`, and
   the runbook's first question ("how many, and were any refused?") is otherwise unanswerable
   without a database query. A passing body is byte-identical to today's.
6. **A webhook that matched no payment counts as missing.** `findPaymentByProviderReference`
   returning null leaves `card_webhook.payment_id` null, so the `not exists` does not see it. That
   is correct: a reference we cannot match is itself a fault worth alerting on.
7. **No migration and no new index.** Both tables are small (one live subscription's billing), the
   extra read runs 24 times a day on the hourly monitor, and a new index would mean a migration to
   apply to dev, test and production while Neon is over quota and `0015_search_trigram_indexes` is
   already waiting. `npm run db:generate` must report no schema change.
8. The two reads run in one `Promise.all` inside `runOpsChecks`, so the route's 8-second budget
   buys one round trip, not two.

## Files likely to change

| File | Change |
| --- | --- |
| `src/lib/monitoring/rules.ts` | `WebhookStats`, the four constants, `webhooksStalled`, `payment_webhooks` in `CheckName`, `webhooks` in `OpsInputs`, `readWebhooks` in `OpsDeps`, `Promise.all` in `runOpsChecks`, `DATABASE_DOWN`, `opsBody` |
| `src/db/queries/ops-health.ts` | `readWebhookStats(db, now)` — one statement, three counts |
| `src/app/api/health/ops/[token]/route.ts` | pass `readWebhooks`; doc comment says webhooks, not M-Pesa callbacks |
| `src/lib/monitoring/rules.test.ts` | unit tests for the rule and the body |
| `src/app/api/health/health-routes.test.ts` | add `readWebhookStats` to the module mock |
| `src/db/queries/ops-health.integration.test.ts` | coverage for the new read |
| `docs/OPERATIONS.md` | replace "Payment webhooks (no automated check)" with the check and its runbook; correct the monitor paragraph's "callbacks" |

## Implementation requirements

**Rule (`src/lib/monitoring/rules.ts`), pure — no database, no clock of its own.**

```ts
export interface WebhookStats {
  /** Card payments confirmed in the judging window. */
  confirmed: number;
  /** Of those, how many have no `card_webhook` event. */
  missing: number;
  /** Webhooks Paystack signed that the IP allowlist refused, in the window. */
  rejected: number;
}

export function webhooksStalled({ confirmed, missing, rejected }: WebhookStats): boolean;
```

- `rejected > 0` fails on its own.
- Otherwise fail when `confirmed >= WEBHOOK_MIN_CONFIRMED` **and**
  `missing >= WEBHOOK_MIN_CONFIRMED` **and** `missing / confirmed >= WEBHOOK_MISSING_SHARE`.
- Fewer than `WEBHOOK_MIN_CONFIRMED` confirmations says nothing: no traffic is not an outage.
- `CheckName` gains `"payment_webhooks"`; `DATABASE_DOWN` sets it `"ok"` (unknown, not failing —
  the existing comment already explains why).
- `opsBody` adds `webhooks: { confirmed, missing, rejected }` **only** when
  `checks.payment_webhooks === "fail"`, after the existing `overdueJobs` / `failingJobs` spreads.
- `runOpsChecks` keeps its `try/catch` → `DATABASE_DOWN`, so either read failing still reports the
  database as the only fault.

**Read (`src/db/queries/ops-health.ts`).**

- One `db.execute(sql`...`)` with three scalar subqueries: `confirmed`, `missing`, `rejected`.
- Window: `from = now − WEBHOOK_WINDOW_MS`, `to = now − WEBHOOK_GRACE_MS`; `confirmed` and
  `missing` filter `payments.confirmed_at >= from and < to` with `method = 'card'` and
  `status = 'confirmed'`; `rejected` filters `payment_events.created_at >= from`,
  `event_type = 'callback_rejected'`, `payload->>'route' = 'card-webhook'`.
- `missing` is the same filter plus `not exists (select 1 from payment_events e where
  e.payment_id = p.id and e.event_type = 'card_webhook')` — served by
  `payment_events_payment_idx`.
- Counts only; cast with `::int` and coerce with `Number(...)` like the deleted `readPushStats`.
  Never select ids, references, amounts, emails or phones.
- Parameters go through the `sql` template, never string concatenation.
- A short comment records why there is no index on `confirmed_at` (decision 7).

**Route.** Pass `readWebhooks: (now) => readWebhookStats(db, now)` alongside `readJobs`. When the
check fails, `console.warn` one line — `[ops] payment_webhooks fail confirmed=… missing=…
rejected=…` — so the counts are in the logs as well as the response.

**Runbook.** Rewrite the "Payment webhooks" section: what the check measures, what it cannot trip
on (abandoned checkouts), the thresholds in plain words, that an hourly monitor means up to an
hour's delay, and the diagnosis order — Paystack dashboard delivery log → `callback_rejected` rows
(configuration, not outage) → confirm `payment-checks` is running, since nothing is lost while
webhooks are down, only late. Keep the existing reassurance and the flagged-payments cross
reference. Correct the monitor paragraph so "jobs and callbacks" reads "jobs and webhooks".

## Security requirements

- The response body stays names, states and counts. No ids, references, amounts or personal data,
  in either the body or the log line (§8).
- The token check, its constant-time comparison and the bare 404 are untouched.
- The new query is read-only and parameterised; it adds no write and no transaction.
- No secret, key or reference is logged. `providerCode` stays the only way a gateway error reaches
  a log.
- `payment_events` stays append-only: the check reads it and writes nothing.

## Acceptance criteria

1. `/api/health/ops/<token>` reports four checks; a healthy body is exactly
   `{ status: "ok", checks: { database, jobs_overdue, jobs_failing, payment_webhooks } }`.
2. Confirmations whose webhooks arrived leave the check `"ok"`; so do zero or one confirmation in
   the window, whatever their webhook state.
3. Two or more confirmations in the window with at least half (and at least two) lacking a
   `card_webhook` event make the check `"fail"` and the route 503.
4. A single `callback_rejected` row for `route = "card-webhook"` in the window makes the check
   `"fail"` on its own.
5. A payment confirmed less than `WEBHOOK_GRACE_MS` ago is not judged at all.
6. When the database cannot be read, `database` is the only failing check.
7. The failing body carries `webhooks` with three integers and nothing else new; the passing body
   gains nothing.
8. `npm run db:generate` reports no schema change.
9. The runbook no longer says an automated check is outstanding, and no file claims the ops route
   checks M-Pesa callbacks.
10. Typecheck, lint, unit tests and build all pass.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build` (a route and server modules change)
- `npm run db:generate` — expected to report no schema change
- `npm run test:integration` — Neon's allowance is exhausted until **2027-01-01** and these tests
  need `TEST_DATABASE_URL` over node-postgres, so record them as **not run**, never as passing.

## Manual test steps after implementation

Steps 2–5 touch the database, so they are **blocked until the Neon reset on 2027-01-01**. Record
them as blocked and run them then.

1. `npm run dev`, then
   `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/api/health/ops/wrong-token` →
   **404**, and the same path with no token → 404. (No database needed.)
2. With the database reachable, `curl -s http://localhost:3000/api/health/ops/$OPS_HEALTH_TOKEN | jq`
   → 200 and four checks, all `ok`, on a quiet database.
3. Insert two card payments confirmed 30 minutes ago with no `card_webhook` event (a scratch SQL
   insert against the dev branch, rolled back afterwards), poll the route → **503**,
   `checks.payment_webhooks = "fail"`, and `webhooks` reading `confirmed: 2, missing: 2,
   rejected: 0`. Add a `card_webhook` event for one of them → still `fail` at a 1/2 share; add one
   for both → back to `ok` and 200.
4. Insert one `callback_rejected` row with `payload.route = "card-webhook"` dated 10 minutes ago →
   **503** with `rejected: 1`, even with no confirmations in the window.
5. Confirm a card payment **5 minutes** ago with no webhook → the check stays `ok` (inside the
   grace).
6. On production after deploy, `curl -s https://verifiedproperties.co.ke/api/health/ops/<token>` —
   expect the database check to be the failing one until the Neon reset, with
   `payment_webhooks: "ok"`, proving the new check does not fire on an unreadable database.
7. Watch the dev server's terminal during step 3 for the single
   `[ops] payment_webhooks fail confirmed=2 missing=2 rejected=0` line, and that nothing else is
   logged.
