# Card webhook: ignore Paystack events that are not ours

## Goal

The Paystack account is shared with FitConnect, and Paystack sends every event to every enabled
webhook endpoint on the account. Once this app's endpoint is added, it will also receive
FitConnect's payment events. Today `handleCardWebhook` stores every signed event in full in
`payment_events` (append-only), matched or not, so FitConnect customers' email, name and phone would
land in this app's database and could never be removed.

After this change, a signed event whose reference is not one of ours (`VPKC-<uuid>`) gets 200 so
Paystack stops retrying, and nothing is recorded. Our own events behave exactly as before.

## References read

- `AGENTS.md` §6 (webhooks: signature over raw bytes, IP allowlist, Verify, `payment_events`
  append-only), §8 (no personal data in logs).
- Paystack webhooks docs (<https://paystack.com/docs/payments/webhooks/>, read 2026-12-30):
  "Webhook endpoints let you send events to more than one URL", and "Paystack sends each event to
  every enabled endpoint that's subscribed to it"; test and live have separate endpoints; the legacy
  `x-paystack-signature` (HMAC-SHA512 of the raw body with the secret key) is sent while the
  integration has a secret key.
- `docs/OPERATIONS.md` "Payment webhooks" (the `payment_webhooks` check).
- FitConnect's handler (`../FitConnect/app/api/webhooks/paystack/route.ts`), read only: it answers
  200 with `unknown_reference` for references it does not know, so our events reaching it are
  harmless there. FitConnect is not changed by this slice.

## Existing code inspected

- `src/lib/card/webhook.ts`: signature, then IP allowlist (`callback_rejected`, payload holds only
  route and reason), then parse, then `recordPaymentEvent("card_webhook", payload: json)` for every
  event, matched or not. Settles only `charge.success` with a matching payment.
- `src/app/api/payments/card/webhook/route.ts`: thin; settles after the response.
- `src/lib/card/config.ts`: `CARD_REFERENCE_PATTERN` (`^VPKC-<uuid>$`), `cardReference`.
- `src/db/queries/ops-health.ts` `readWebhookStats`: counts our confirmed card payments with no
  `card_webhook` event, and `callback_rejected` rows for `card-webhook`. A `card_webhook` row with
  a null `payment_id` counts nowhere, so dropping foreign events changes no count.
- Refunds are recorded by billing admins (`src/lib/billing/admin-actions.ts`), not through Paystack
  refund webhooks, so no refund event is needed.
- Tests: `src/lib/billing/billing-ui.integration.test.ts` "refuses an unsigned webhook without
  recording it, and settles a signed charge.success"; `src/lib/card/card.test.ts`.

## Decisions

1. **Ownership test:** an event is ours only when `data.reference` matches `CARD_REFERENCE_PATTERN`.
   Everything else is foreign: another app's reference, no `data`, no `reference`, events with no
   transaction (transfers, customer identification), and an unparsable event shape.
2. **Order stays signature → IP → ownership → record.** Foreign events must still pass the
   signature (they are signed with the same key) and the IP allowlist. A foreign event from a wrong
   IP is still recorded as `callback_rejected`: that row holds no payload and the refusal is a
   configuration fault worth alerting on.
3. **Foreign events get 200 and record nothing.** No `payment_events` row, no settlement. Log one
   line `[card] webhook ignored: not our reference event=<name>`, with the event name only. No
   reference, email or amount goes in the log.
4. **A `VPKC-` reference with no matching payment is still recorded** as `card_webhook` with a null
   `payment_id`, as today. It is our reference, so a miss is a fault worth keeping.
5. **No schema change, no migration, no cleanup.** No webhook has reached this app yet (launch
   checklist), so there are no foreign rows to remove.
6. Unparsable JSON from a valid signature keeps its 400.

## Files likely to change

- `src/lib/card/webhook.ts`: the ownership check and the ignored path; update the doc comment.
- `src/lib/card/config.ts`: export `isCardReference(value: unknown): value is string` if a helper
  reads better than an inline regex test.
- `src/lib/card/card.test.ts`: unit test for `isCardReference`.
- `src/lib/billing/billing-ui.integration.test.ts`: webhook cases below.
- `docs/OPERATIONS.md` "Payment webhooks": the account is shared with FitConnect; foreign events are
  acknowledged and not stored; how to add this app's endpoint.
- `docs/implementation-plan-v2.md` launch checklist, webhook line: note the shared account and the
  endpoint to add.

## Implementation requirements

- Keep `handleCardWebhook` small: a guard after parsing, before `findPaymentByProviderReference`.
- Return type unchanged: `{ status: 200 }` with no `settlePaymentId` for ignored events.
- No new dependency, env var or route.

## Security requirements

- No unsigned body is ever acknowledged differently from today (still 401, nothing recorded).
- Foreign events must not reach `payment_events`, logs (beyond the event name) or Sentry.
- Our own `charge.success` still settles only through Verify, after the response.

## Acceptance criteria

- A signed event with a foreign reference (e.g. `FC-123`) returns 200, adds no `payment_events`
  row of any type, and returns no `settlePaymentId`.
- Signed events with no `data`, or `data` without `reference`, return 200 and record nothing.
- A signed `charge.success` with our reference still records one `card_webhook` and returns its
  `settlePaymentId` (existing test).
- A signed event with a well-formed `VPKC-` reference matching no payment records a `card_webhook`
  row with a null `payment_id`.
- An unsigned body still returns 401 and records nothing.
- `readWebhookStats` behaviour is unchanged (existing `ops-health.integration` tests pass).

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run test:integration`. It needs the Neon test branch; if Neon refuses the connection (quota),
  report it and do not claim the integration tests passed.
- `npm run build`, since a server module changes.

## Manual test steps after implementation

1. Deploy: commit, push, then `npm run deploy:vinext` (the Worker is the live host).
2. Probe, which is unsigned and changes nothing:
   `curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "content-type: application/json" --data '{}' https://verifiedproperties.co.ke/api/payments/card/webhook`
   should still print `401`.
3. Add this app's endpoint through Paystack's API. The dashboard has a single Webhook URL field;
   leave it as it is for FitConnect, and don't put two URLs in it. With the live secret key (from
   the environment, never printed or committed):
   `POST https://api.paystack.co/integration/webhooks/endpoints` with
   `{"name":"VerifiedPropertiesKE","url":"https://verifiedproperties.co.ke/api/payments/card/webhook","events":["charge.success"]}`.
   Keep the returned `webhook_url_code` in `docs/OPERATIONS.md`. Then
   `POST /integration/webhooks/endpoints/<code>/ping`. The Worker log should show
   `[card] webhook ignored: not our reference event=ping`, which proves delivery and signature end
   to end. Also confirm FitConnect still receives events.
4. Make the KES 1 test payment on the live site. Expect the plan to activate within seconds and a
   `[card] webhook charge.success` line in the Worker logs (`npx wrangler tail
   verified-properties-ke`).
5. When FitConnect next takes a payment, the Worker log shows `[card] webhook ignored: not our
   reference event=charge.success`, and FitConnect still settles it.
6. Refund the KES 1 payment and record it as a refund in the billing admin, per the go-live check.
