# e2e journey: open the invoice without a Pay button

## Goal

`e2e/journey.spec.ts` flow 3 fails, and flows 4–7 never run because they depend on it. Flow 5
has the same problem. Both call `payOpenInvoice`, which clicks the checkout's **"Pay KSh …"**
button. The e2e server deliberately runs without a Paystack key (`e2e/support/env.ts` sets
`PAYSTACK_SECRET_KEY: ""`), so since the Daraja removal (`356a968d`, 2026-12-24) checkout shows only
"Payments are not set up yet. Please try again later." and there is no button. The test was
rewritten in that same commit but could not have passed. It never ran, because Neon was over its
quota from 2026-12-21.

Make the journey pass again without a payment gateway, keeping what it is meant to prove: an
invoice paid off-platform and recorded by a billing admin activates the plan through the same
confirmation code (`confirmPayment`) as a gateway payment.

## References read

- `AGENTS.md` §6 (entitlement only from confirmed payments, decided on the server; prices from
  `plans`), §9 (checks).
- `docs/OPERATIONS.md` §8 (e2e runs on the dev project's `e2e` branch; every database helper
  refuses any other endpoint; the e2e server has no Paystack key).
- `prompts/remove-daraja-paystack-only.md` (why the M-Pesa button went).

## Existing code inspected

- `e2e/journey.spec.ts`: `payOpenInvoice(page, browser, email)` clicks "Pay KSh", reads the newest
  invoice for the user from the database, then records it as a billing admin at
  `/admin/billing/record` (fields "Invoice number", "M-Pesa receipt", "Amount paid (KES)", button
  "Record and activate"). Called in flow 3 (`checkout?plan=starter`) and flow 5
  (`checkout?plan=verification`).
- `src/app/account/billing/checkout/page.tsx`: returns the "Payments are not set up yet" alert when
  `cardPaymentsEnabled()` is false, before any invoice is opened, for listing and verification
  plans alike.
- `src/lib/card/start-card-payment.ts`: the Pay button's action. Its invoice comes from
  `resolvePurchase` + `preparePlanInvoice` (`src/lib/billing/prepare-invoice.ts`), then it calls
  Paystack. For a verification plan, `preparePlanInvoice` also opens the review request in the same
  transaction.
- `e2e/support/scripts.ts`: `runNodeScript` runs project code with `e2eProcessEnv()`, which has
  already passed the e2e endpoint guard. `grantPlatformAdmin` and `runJob` use it.
- `scripts/seed.ts`: builds `withTransaction` from a Drizzle `db.transaction`.

## Decisions

1. **Open the invoice with the app's own code, from an e2e helper script.** Add
   `e2e/support/open-invoice.ts`: given an email and a plan code, it finds the user, runs
   `resolvePurchase` then `preparePlanInvoice` (the exact functions the Pay button uses before it
   calls Paystack), and prints `{"invoiceNumber":…,"amountKes":…}` as one JSON line. It runs through
   `runNodeScript`, so only against the guarded e2e database. A refusal (`no_profile`,
   `plan_not_found`, `use_schedule`, …) exits non-zero with the code.
2. **The checkout page is still visited and asserted.** The test opens checkout as now, asserts the
   URL and the "Payments are not set up yet" alert, then opens the invoice through the helper. If a
   gateway is ever added to the e2e server, that assertion fails and points here.
3. **No application code changes.** No Paystack override, no test-only branch in `src/`.
4. **Recording stays as it is:** the admin form at `/admin/billing/record`, which is the
   off-platform path a billing admin really uses.
5. *Alternative, not chosen:* a fake Paystack for the e2e server (a configurable base URL in
   `src/lib/card/config.ts`, a local stub for initialize and Verify, Playwright intercepting
   `checkout.paystack.com`). It would cover the real Pay button and return page, but it adds a
   payments knob to production code, and the integration tests already cover that path with a fake
   gateway.

## Files likely to change

- `e2e/support/open-invoice.ts` (new): the helper script.
- `e2e/support/scripts.ts`: `openInvoice(email, planCode)` wrapping `runNodeScript` and parsing the
  JSON line.
- `e2e/journey.spec.ts`: `payOpenInvoice` uses `openInvoice` instead of the button, asserts the
  checkout alert, and takes the plan code. Update its doc comment and the stale "M-Pesa
  (simulated)" comment in flow 3.
- `docs/OPERATIONS.md` §8: one line saying checkout shows "not set up" on the e2e server and the
  journey opens invoices through the helper.

## Implementation requirements

- The helper builds its database and `withTransaction` the way `scripts/seed.ts` does, and reads
  `DATABASE_URL_UNPOOLED` / `DATABASE_URL` from the environment `runNodeScript` passes. It refuses
  to run if `E2E_DATABASE_URL_UNPOOLED` is unset or differs from the URL it would use, so it can
  never be pointed at dev or production by hand.
- Run with `--conditions=react-server --import tsx`, like `runJob`.
- Output: exactly one JSON line on stdout; diagnostics go to stderr.
- Keep `payOpenInvoice` small. Flows 3 and 5 pass `"starter"` and `"verification"`.

## Security requirements

- The helper touches only the e2e database (guard above); nothing in it ships with the app.
- No secrets are printed: the helper outputs only the invoice number and amount.

## Acceptance criteria

- `npm run e2e -- e2e/journey.spec.ts` passes all its tests (flows 3–7), not just setup.
- Flow 3 still proves the Starter plan becomes `active` after the admin records the payment; flow
  5 still opens the verification review and ranks the agent in the verified tier after approval.
- The checkout page is asserted to show "Payments are not set up yet" on the e2e server.
- No file under `src/` changes.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run e2e -- e2e/journey.spec.ts` against the dev project's `e2e` branch (with
  `E2E_SKIP_RESET=yes` unless `NEON_API_KEY` is set). The journey uses unique tags, so leftover
  rows from earlier runs don't collide.
- No `npm run build`: nothing in the app changes.

## Manual test steps after implementation

1. `npm run e2e -- e2e/journey.spec.ts` (PowerShell: `$env:E2E_SKIP_RESET="yes"; npm run e2e -- e2e/journey.spec.ts`).
2. Expect the setup plus flows 3–7 to pass, in about 10–15 minutes.
3. `npm run e2e:report` opens the HTML report. Flow 3's steps show the checkout alert, then the
   admin recording the invoice.
