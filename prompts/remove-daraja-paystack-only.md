# Remove Daraja; collect payments through Paystack only

## Goal

Stop collecting payments through Safaricom Daraja. Paystack becomes the only gateway, and it keeps
collecting M-Pesa — through Paystack's `mobile_money` channel rather than our own STK Push and C2B
Paybill integration. No user-visible loss of M-Pesa as a payment method; what goes is the Daraja
client, its callbacks, its scripts and its operational surface.

This is a removal, not a migration: `src/lib/card/*` (Paystack) is already complete and wired to
checkout, the webhook route and the `payment-checks` job.

## References read

- `AGENTS.md` — §4 stack (lists M-Pesa Daraja), §6 non-negotiable business rules (entitlement,
  payments, callbacks — written around STK Query, `CheckoutRequestID` and C2B), §7 data
  conventions (phones for Daraja), §8 security (Daraja keys), §9 commands.
- `docs/OPERATIONS.md` — cutover steps 2 and 5, the `MPESA_CALLBACK_TOKEN` rotation row.
- Owner decisions in this session, 2026-12-24 (recorded under "Decisions" below).
- Paystack Kenya docs on the M-Pesa / mobile money channel and KES:
  <https://paystack.com/docs/v2/ke/payments/channels/mpesa>,
  <https://paystack.com/docs/v2/ke/payments/channels/mobile-money>.

## Existing code inspected

Daraja-specific, to be deleted:

- `src/lib/mpesa/`: `daraja.ts`, `client.ts`, `password.ts`, `payloads.ts`, `result-codes.ts`,
  `settle.ts`, `start-payment.ts`, `simulator.ts`, `c2b.ts`, `callback-route.ts`, `index.ts`, and
  the M-Pesa half of `config.ts`, plus their tests.
- Routes: `src/app/api/payments/stk/[token]/route.ts`,
  `src/app/api/payments/c2b/validation/[token]/route.ts`,
  `src/app/api/payments/c2b/confirmation/[token]/route.ts`.
- Scripts: `mpesa-pay.ts`, `mpesa-simulate.ts`, `mpesa-status.ts`, `mpesa-register-c2b.ts`.
- `src/test/fake-daraja.ts`.

**Gateway-neutral code that currently lives under `src/lib/mpesa/` and that Paystack depends on.**
This is the crux: deleting the folder wholesale breaks Paystack.

| Import | Used by |
| --- | --- |
| `@/lib/mpesa/confirm` → `confirmPayment`, `closePayment`, `ConfirmOutcome` | `src/lib/card/settle-card.ts` |
| `@/lib/mpesa/callback-guard` → `parseCidrs`, `Cidr` | `src/lib/card/config.ts` |
| `@/lib/mpesa/callback-guard` → `ipAllowed`, `requestIp` | `src/lib/card/webhook.ts` |
| `@/lib/mpesa/callback-request` → `readRawBody` | `src/lib/card/webhook.ts` |
| `@/lib/mpesa/deps` → `PaymentDeps` | `src/lib/jobs/types.ts` |
| `@/lib/mpesa` → `getPaymentDeps` | `src/lib/jobs/app-deps.ts` |

`scripts/lib/mpesa-script.ts` is the same trap outside `src/`: its `parseArgs` and `run` are used by
`jobs-run.ts`, `jobs-schedule.ts` and the seed script, none of which are M-Pesa.

Other callers of `@/lib/mpesa`: `src/app/account/billing/actions.ts`,
`src/app/account/billing/checkout/page.tsx`, `src/app/account/billing/page.tsx`,
`src/app/api/health/ops/[token]/route.ts`, `src/app/properties/actions.ts`,
`src/db/queries/billing-admin.ts`, `src/db/seed/seed.ts`, `src/lib/billing/admin-actions.ts`,
`src/lib/jobs/payment-checks.ts`.

Database: `payment_method` enum is `["stk_push", "c2b_paybill", "manual", "card"]`; `payments` holds
`checkout_request_id`, `merchant_request_id`, `mpesa_receipt`, `phone_e164`, with checks
`payments_stk_has_checkout_id` and `payments_confirmed_has_receipt` (the latter satisfied by
`mpesa_receipt` **or** `provider_reference`).

## Decisions and assumptions

1. **M-Pesa stays, through Paystack** (owner, 2026-12-24). `src/lib/card/paystack.ts` currently
   sends `channels: ["card"]`; it becomes `["card", "mobile_money"]`. Currency is already `KES` and
   the amount is already sent in the smallest unit (`amountKes * 100`), which the working card flow
   confirms. Paystack charges about 1.5% per M-Pesa transaction.
2. **Keep the M-Pesa columns, enum values and past rows** (owner, 2026-12-24). Stop writing them;
   do not drop them and do not recreate `payment_method`. Payment history and reconciliation stay
   readable, and live owner data from 2026-11-06 is untouched.
3. The gateway-neutral core is **moved, not rewritten**: `src/lib/mpesa/` → `src/lib/payments/`
   (`confirm.ts`, `callback-request.ts`, `deps.ts`) and `callback-guard.ts` → `src/lib/payments/cidr.ts`.
   Pure moves plus import rewrites, so the diff stays reviewable and behaviour is unchanged.
4. `scripts/lib/mpesa-script.ts` → `scripts/lib/script.ts`, same exports.
5. Cutover step 5 (Safaricom C2B URLs) is **deleted, not deferred**. The unresolved `600979`
   shortcode question from earlier today dies with it; nothing needs registering with Safaricom.
   The sandbox registration already made against `600979` is left as it is — it cannot be withdrawn,
   only overwritten, and once the routes are gone any callback to them 404s.
6. "Manual" payments (`method = 'manual'`, admin-recorded) are unaffected.
7. Naming: the user-facing word stays **M-Pesa**; only the integration name (Daraja) disappears.

## Files likely to change

- Delete: the Daraja files, three routes, four scripts, `src/test/fake-daraja.ts`, and the
  M-Pesa-only tests (`config.test.ts`, `daraja.test.ts`, `password.test.ts`, `payloads.test.ts`,
  `result-codes.test.ts`, `payments.integration.test.ts`).
- Move: `src/lib/mpesa/{confirm,callback-request,deps}.ts` → `src/lib/payments/`;
  `callback-guard.ts` → `src/lib/payments/cidr.ts`; `scripts/lib/mpesa-script.ts` →
  `scripts/lib/script.ts`. Rewrite every importer listed above.
- `src/lib/card/paystack.ts` — add the `mobile_money` channel.
- `src/lib/card/config.ts`, `webhook.ts`, `settle-card.ts` — import from `@/lib/payments/*`.
- `src/lib/jobs/payment-checks.ts` — drop `settleStkPayment` / `settleStkWithoutCallback`; keep the
  card path (`settleCardPayment`, `closeStaleCardPayment`).
- `src/lib/jobs/reconciliation.ts` and `src/db/queries/reconciliation.ts` — retire the
  `unmatchedPaybill` check; keep the rest. Reword the comment about hand-checking the M-Pesa
  statement, which existed because Daraja's APIs gave no statement.
- `src/app/account/billing/checkout/page.tsx`, `card-return/page.tsx`,
  `src/app/account/billing/{page.tsx,actions.ts}`, `src/app/pricing/page.tsx` — one payment path.
  Remove the phone-number entry and STK "check your phone" waiting state; remove the
  `cardPaymentsEnabled` fork and its "M-Pesa only" fallback, since there is no fallback left.
- `src/app/api/health/ops/[token]/route.ts`, `src/db/queries/ops-health.ts` — drop the M-Pesa
  configuration probe.
- `src/lib/env.ts` and `.env.example` — remove all eight `MPESA_*` variables.
- `src/db/seed/seed.ts`, `e2e/support/scripts.ts`, and the tests listed as touching M-Pesa.
- `package.json` — remove the four `mpesa:*` scripts.
- `AGENTS.md` (§4, §6, §7, §8 — 9 mentions), `docs/implementation-plan-v2.md`,
  `docs/OPERATIONS.md` (cutover steps 2 and 5, the token-rotation row).

## Implementation requirements

Work in this order, so the tree type-checks at each step:

1. Move the shared core and rewrite imports. No behaviour change. `npm run typecheck` and
   `npm test` must pass here, before anything is deleted.
2. Add `mobile_money` to the Paystack channels.
3. Delete the Daraja modules, routes, scripts and tests.
4. Simplify the checkout and billing UI to the single Paystack path.
5. Remove the `MPESA_*` env schema and `.env.example` entries; remove the `mpesa:*` package scripts.
6. Update the docs and `AGENTS.md` last, so they describe what the code now does.

Keep to the project's standards: small functions, explicit types, `server-only` on server modules,
no `any`, no unrelated refactors. Do not touch billing rules, entitlement, ranking or verification.

## Security requirements

- The Paystack secret key stays server-only; the browser is still only ever sent to
  `https://checkout.paystack.com` (`isPaystackCheckoutUrl` keeps gating the redirect).
- The webhook keeps **both** defences: Paystack's signature over the raw bytes and the IP
  allowlist. `readRawBody` and the CIDR helpers move unchanged — a rewrite here would be the easy
  way to break signature verification silently.
- `PAYSTACK_WEBHOOK_ALLOWED_IPS` keeps its current semantics: unset means Paystack's published IPs
  for a live key and no enforcement for a test key. Confirm the empty string still reads as falsy,
  so it can never become an empty (truthy) allowlist that rejects everything.
- Removing `MPESA_CALLBACK_TOKEN` must not leave any route reachable without a guard: after the
  deletion, `/api/payments/stk/*` and `/api/payments/c2b/*` must 404 as unknown paths.
- Amount still comes from the `plans`/`invoices` tables server-side, never the browser; repeated
  webhooks stay idempotent on `provider_reference`.
- No secret, phone number or email in logs.

## Acceptance criteria

1. No file under `src/`, `scripts/` or `e2e/` imports `@/lib/mpesa` or mentions Daraja, STK or C2B,
   except where it names historical `payment_method` values or past columns.
2. Paystack's Initialize call sends `channels: ["card", "mobile_money"]`, `currency: "KES"`.
3. The three M-Pesa routes are gone and return 404 on the deployed app.
4. `payment_method` still has all four values; `checkout_request_id`, `merchant_request_id`,
   `mpesa_receipt` and `phone_e164` still exist, with their constraints, and no migration drops
   them. `npm run db:generate` produces **no** new migration — a generated migration means
   something was changed that should not have been.
5. Checkout offers exactly one path, labelled so a payer still recognises M-Pesa as available.
6. `payment-checks` settles card payments only; `reconciliation` runs without the Paybill check.
7. The ops health route no longer reports M-Pesa configuration.
8. `AGENTS.md` §4 and §6 describe Paystack as the gateway, keep every rule that is still true
   (entitlement from confirmed payments only, prices from `plans`, idempotent callbacks, amount
   mismatch flagged never activated, append-only `payment_events`), and drop only the
   Daraja-specific mechanics.
9. Typecheck, lint, unit tests and build all pass.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build` (routes and server modules change)
- `npm run db:generate` — expected to report no schema change
- `npm run test:integration` only if `TEST_DATABASE_URL` is reachable; Neon is over quota until
  2027-01-01, so record it as not run rather than claiming a pass.

## Manual test steps after implementation

Neon is over quota until 2027-01-01, so anything touching the database cannot be exercised now. Note
each of these as blocked rather than passed, and run them after the reset.

1. `npm run dev`, sign in, go to `/account/billing/checkout` for an unpaid invoice. One payment
   button; no phone-number field.
2. Click through to Paystack's hosted checkout (test key) and confirm the page offers both **Card**
   and **M-Pesa**, with the amount in KES.
3. Pay with Paystack's M-Pesa test flow; confirm the return page and that the invoice becomes paid,
   listings are restored and the badge returns.
4. Replay the webhook with the same reference; confirm nothing changes and `payment_events` gains
   the duplicate as an append-only row.
5. Send a webhook from an IP outside the allowlist with a live-mode key; expect a rejection.
6. `curl -s -o /dev/null -w "%{http_code}" -X POST https://<host>/api/payments/c2b/confirmation/x`
   and the same for `/api/payments/stk/x` — expect **404**, and `GET` to be 404 too, not 405, since
   the routes are gone.
7. `npm run jobs:run -- --job payment-checks` and `--job reconciliation`; both complete with no
   M-Pesa work attempted.
