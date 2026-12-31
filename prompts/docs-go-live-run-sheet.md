# Go-live run sheet for 2027-01-01 (Neon reset day)

## Goal

Write one ordered checklist the owner can follow on 1 January 2027, when Neon's Free compute quota
resets and production's database comes back. It turns the open launch-checklist items that only
waited for the database into a single morning's run, each with how to do it, what "pass" looks
like, and what to do if it fails.

Docs only: `docs/GO_LIVE_RUN_SHEET.md`. No code, schema, data or provider changes: the sheet tells
the owner what to run; nothing is run while writing it.

## References read

- `AGENTS.md` — §6 payments (Verify before acting, webhooks, `payment_events` append-only), §8
  security, §9 "never run destructive tests or real payments against production outside the
  go-live check".
- `docs/implementation-plan-v2.md` §12 Payments go-live, §15 launch checklist (open lines: live
  payment end to end, real webhook delivery, reconciliation checked, email lines blocked by Resend),
  §16 (plan prices still to be set).
- `docs/OPERATIONS.md` — §1 monitors (`/api/health` proves nothing about the database; the ops
  endpoint `/api/health/ops/<OPS_HEALTH_TOKEN>` does), "Payment webhooks" (endpoint `WHK_eb4fc969`,
  `charge.success` only, shared account with FitConnect, "clear the sandbox billing rows before the
  first real payment"), `jobs_overdue` runbook, Google sign-in.
- `docs/BILLING_PROCESS.md` §4.3 refund steps and gap G2 (a confirmed payment's refund goes in the
  manual refund log).
- `prompts/card-webhook-foreign-events.md` manual steps 4 to 6.
- Memory notes: the outage and the three waiting steps; Google sign-in untested and the consent
  screen possibly in "Testing"; production is `br-mute-star-b92vpkso` / `ep-summer-morning-b9otl4v9`
  in `falling-sky-58396938`; read-only SQL on production works through the Neon MCP.

## Existing code inspected

- `src/db/seed/sandbox-plans.ts` — production's plans are still the sandbox version 1 prices:
  Starter KES 1 (3 listings), Pro KES 2, Agency KES 3, Verification KES 1. So the KES 1 test is a
  Starter (or Verification) checkout. Real prices are a new plan version, still to be set.
- `src/lib/card/paystack.ts` — checkout offers `card` and `mobile_money`.
- `src/lib/card/webhook.ts` — the log lines to watch: `[card] webhook charge.success
  reference=VPKC-…`, and `webhook ignored: not our reference` for FitConnect's events.
- `src/lib/jobs/schedules.ts` — `reconciliation` runs at 01:00 Nairobi, so the first report that
  includes the test payment is the one written early on 2 January; `grace-expiry` runs hourly and
  will pause any plan that lapsed during the outage on its first run.
- `drizzle/` — 16 migrations, none added since November; whether production has `0015` is still
  unconfirmed (an index swap only, nothing reads it).

## Decisions and assumptions

1. **Sandbox billing rows stay for now.** The runbook says to clear them before the first real
   payment, but doing that tomorrow is destructive (`payment_events` is append-only, so it means a
   branch reset or a trigger drop) and the demo agency's listings hang off a test activation. The
   KES 1 test doesn't need them gone: you check that one transaction by its reference. The sheet
   lists the clearing as a separate step for public-launch day, with real prices. **Owner to confirm.**
2. **Order:** confirm the database is back → read-only checks → smoke checks (photo, Google) →
   the KES 1 payment with the Worker log open → refund → day-2 reconciliation. The payment comes
   after the read-only checks so a broken database or job queue is found before money moves.
3. **Who does what:** each step is marked **You** (browser, phone, Paystack and Google dashboards,
   anything needing a secret) or **Claude** (read-only SQL through the Neon MCP, the Worker log
   tail, the webhook probe). No step writes to production except the payment itself and the
   app's own reactions to it.
4. **Times in Nairobi time.** The reset is expected at the start of 1 January UTC (03:00 Nairobi),
   but the sheet says to trust the ops endpoint, not the clock.
5. **Go/no-go:** a failure in steps 1 to 3 stops the run (no payment). The photo and Google checks
   don't block the payment.
6. **Compute is scarce:** production is still on the Free plan, the cause of the outage. The sheet
   keeps the run short and ends with the recommendation to move production off Free before real
   listers pay.
7. **Results are recorded** in the sheet itself (a results column), and on success the launch
   checklist lines are ticked in a follow-up change, not by the sheet.

## Files likely to change

- `docs/GO_LIVE_RUN_SHEET.md` — new.
- `docs/OPERATIONS.md` — one line under "Payment webhooks" → "At go-live" pointing to it.

## Implementation requirements

The sheet, in this order, each step with **Who**, **Do**, **Pass**, **If it fails**, and a blank
result cell:

0. **Before you start:** have the Paystack dashboard, the Upstash console, admin → Billing and
   `npx wrangler tail verified-properties-ke` ready; your phone for M-Pesa; the ops token.
1. **Database is back:** the ops endpoint returns 200 with every check `ok` (or only `jobs_overdue`,
   which clears once jobs run). The homepage and `/properties` show listings.
2. **Jobs are running again:** admin → Jobs & emails shows fresh finished runs within the hour;
   QStash schedules present and not paused. Expect `grace-expiry` to pause plans that lapsed
   during the outage.
3. **Read-only SQL (Claude):** the foreign-event count (stop and decide if above 0, because those
   rows hold another business's customers' details); production's migration count matches the
   repo's 16; current plan prices (confirms Starter is KES 1).
4. **Webhook probe (Claude):** an unsigned POST still returns 401 (live key loaded).
5. **Photo upload on the Worker (You):** add one photo to a listing, see it on the public page.
6. **Google sign-in (You):** private window, Continue with Google, lands signed in; note whether
   the consent screen is still in Testing.
7. **The KES 1 payment (You, with Claude watching the log):** pay for Starter with M-Pesa (and
   optionally a second with a card). Pass: Paystack shows success; the log shows
   `webhook charge.success reference=VPKC-…`; the plan shows paid until 30 days later; admin →
   Billing shows it Confirmed with no flag. Note: no receipt email (Resend skipped). If Paystack
   refuses KES 1 as below its minimum, stop and record it.
8. **Refund it (You):** `BILLING_PROCESS.md` §4.3 steps 1 to 5 in Paystack; add the line to the
   refund log (G2, because the payment is Confirmed). The plan stays paid; that's expected.
9. **Day 2, 2 January (You):** admin → Billing → "Nightly reconciliation" shows the test payment
   and no failing checks; compare it with Paystack's settlement for the same day. Check the refund
   arrived on the phone or card.
10. **After the run:** which checklist lines can be ticked; what still blocks launch (Resend
    domain, eTIMS/VAT, legal review, real plan prices, clearing sandbox rows, moving off Neon Free).

Plain words, "you" for the owner. Commands copy-pasteable. No secrets: the ops token, keys and
connection strings appear as placeholders.

## Security requirements

- No secret values, tokens, connection strings or personal data in the sheet.
- Every SQL step is a `select`. Nothing in the sheet edits production rows by hand.
- The only real money is the KES 1 test (and an optional second), refunded the same day.

## Acceptance criteria

1. `docs/GO_LIVE_RUN_SHEET.md` has steps 0 to 10 with Who, Do, Pass and If it fails.
2. It names the exact log lines, screens and SQL, matching the code and `OPERATIONS.md`.
3. Steps 1 to 3 are marked as stop-the-run gates.
4. The sandbox-row clearing is a later step, not tomorrow's, per decision 1.
5. `grep -nE "sk_(live|test)_|postgres(ql)?://|[0-9]{9,}" docs/GO_LIVE_RUN_SHEET.md` finds nothing.

## Checks to run

Docs only. `npm run lint` once (ESLint runs over the repository), the grep in criterion 5 and
`git diff --stat`.

## Exact manual test steps (after implementation)

1. Read the sheet tonight end to end and check you have everything step 0 lists.
2. Tomorrow, run it top to bottom and fill in the results column; send me the results and I'll
   tick the checklist lines that passed.
