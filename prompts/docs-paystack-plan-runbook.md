# Correct the plan, the runbook and the published payment copy for Paystack

## Goal

Make every place that *describes* how the product takes money agree with the code. Daraja was
removed on 2026-12-24 (`prompts/remove-daraja-paystack-only.md`, commit `356a968d`); that commit
updated `AGENTS.md` and `docs/OPERATIONS.md` and nothing else, leaving four documents wrong:

1. `docs/implementation-plan-v2.md` — still specifies STK Push, Safaricom callbacks, the C2B Paybill
   fallback and "Paystack as an optional Phase 5 addition" across 40-odd lines. It ranks above
   prompt files in `AGENTS.md` §1, so every later decision reads from a document that contradicts
   the code.
2. `docs/OPERATIONS.md` — four live-instruction spots (the rest is a correct dated record).
3. `src/app/privacy/page.tsx` — the published privacy notice names **Safaricom (M-Pesa Daraja)** as
   a processor we share data with, describes Paystack as cards only, says we collect the M-Pesa
   phone number you pay from, and names **Vercel** as the host.
4. `src/app/subscription-policy/page.tsx` — the published payment policy tells listers to pay by
   "a prompt on your phone, or Paybill", says payments are "confirmed with Safaricom or Paystack",
   and offers a Paybill recovery path that no longer exists.

Plus one user-facing string: the only error the payment start can show tells the payer to use a
method that no longer exists.

Two rules for the rewrite:

- **The plan is a specification: correct it in place** so it reads true today, with one dated
  amendment bullet in §1 recording that the gateway changed, so the history is not erased.
- **The runbook is partly a record: do not rewrite history.** The cutover log and "Required
  provider updates before cutover" already carry dated annotations and strikethroughs for the
  removal and are correct as records. Only live instructions change.

## References read

- `AGENTS.md` — §1 source-of-truth order (the plan is #2), §4 stack (Paystack, `card` and
  `mobile_money`), §6 non-negotiable rules (entitlement from confirmed payments; Verify before
  acting; signature over raw bytes, IP allowlist, `payment_events` append-only; the Daraja removal
  note), §7 data conventions, §8 security, §9 commands, §10 code standards.
- `docs/implementation-plan-v2.md` — §1, §2 stack table and privileged keys, §4 in full, §6 data
  model, §7 roadmap, §9 Phase 1, §10 Phase 2, §12 Phase 4, §13 Phase 5, §14 cross-cutting, §15
  launch checklist, §16 defaults.
- `docs/OPERATIONS.md` — §1 monitors, §2 "Payment webhooks" and "Flagged payments", §4 "Restore from
  backup" step 5, §5 "Rotate a secret", §7 "Not monitored yet", §8 the end-to-end suite, "Runtime
  configuration", "Cutover, 2026-12-24", "Required provider updates" steps 2 and 5.
- `prompts/remove-daraja-paystack-only.md` — decisions 1 (M-Pesa stays through `mobile_money`),
  2 (M-Pesa columns and past rows kept and readable), 6 (admin-recorded `manual` payments
  unaffected), 7 (the user-facing word stays "M-Pesa"; only "Daraja" disappears).
- `prompts/paystack-webhook-stall-check.md` — what the `payment_webhooks` check measures.
- `prompts/s20-legal-content.md` is **not** re-litigated: the legal pages' structure, tone and
  `LEGAL.effectiveDate` draft mechanism stay exactly as that slice built them.

## Existing code inspected

The flow, so the rewritten §4 and the public copy describe the real thing:

- `src/lib/card/paystack.ts` — Initialize and Verify with the secret key, 10 s timeouts, Zod-parsed
  responses; `amount: String(amountKes * 100)`, `currency: "KES"`,
  `channels: ["card", "mobile_money"]`, `callback_url`; `transactionIdFromRaw` reads the 64-bit id
  from raw text because `JSON.parse` would round it.
- `src/lib/card/start-card-payment.ts` — eligibility and plan-change rules, invoice, then Initialize
  *after* the transaction commits; `POLICIES.paymentStartPerUser`; the browser goes to Paystack's
  hosted page. **`CARD_UNAVAILABLE_MESSAGE`** is declared here and used for exactly two codes,
  `not_configured` (no key on the host) and `gateway_unavailable` (Initialize failed, timed out, or
  the invoice could not be prepared). Nothing outside this file imports it, and no test asserts the
  literal.
- `src/lib/billing/prepare-invoice.ts` — `PURCHASE_MESSAGES`, the tone the new string must match:
  short, second person, one action.
- `src/lib/card/webhook.ts`, `signature.ts` — signature over the raw bytes first, then the IP
  allowlist; records `card_webhook`, or `callback_rejected` carrying the refused IP.
- `src/lib/card/settle-card.ts` — confirms only when Verify says `success`; records the `channel`
  and, for a card, `brand` and `last4`. **No phone number.**
- `src/db/queries/payments.ts` — `insertCardPayment` writes `invoiceId`, `providerReference`,
  `amountKes`, `method: "card"`, `status: "pending"` and nothing else: **we do not collect the
  M-Pesa number a payer pays from.** Paystack does, on its own page.
- `src/lib/jobs/payment-checks.ts` — `CARD_VERIFY_AFTER_MS` 15 min behind the Redis wake gate: the
  backstop when a webhook never arrives.
- `src/lib/jobs/reconciliation.ts`, `src/db/queries/reconciliation.ts` — the nightly checks and the
  previous Nairobi day's totals for a hand check against the gateway's settlement report.
- `src/db/schema.ts` — `payment_method` still `["stk_push","c2b_paybill","manual","card"]`;
  `payments` still holds `checkout_request_id`, `mpesa_receipt`, `phone_e164`;
  `payments_confirmed_has_receipt` is satisfied by `mpesa_receipt` **or** `provider_reference`.
  Kept by removal decision 2, so they are described as legacy, not current.
- `src/app/privacy/page.tsx` — `SECTIONS`, the `Cards` processor list, the "Payments" and rate-limit
  entries; retention uses `PAYMENT_RECORD_YEARS`.
- `src/app/subscription-policy/page.tsx` — the "Paying and renewing", "Wrong, duplicate or missing
  payments" and "Refunds and disputes" bullet lists.
- `src/lib/legal.ts` and `src/components/legal/LegalPage.tsx` — `LEGAL_LAST_UPDATED = "2026-11-10"`
  is shared by every legal page and shown as "Last updated"; `LEGAL.effectiveDate` is still `null`,
  so all of them carry the Draft notice.
- `e2e/journey.spec.ts` — Paystack's hosted page cannot be driven by a test, so the open invoice is
  settled the way an off-platform payment is: a billing admin records it. There is no simulator.
- `src/app/links.test.ts`, `src/app/route-guards.test.ts` — what the public pages are asserted on,
  so the copy edits do not break a test silently.

## Decisions and assumptions

1. **Correct the plan in place, plus one dated amendment.** Rewriting §4 as though Paystack were
   always the gateway would leave the next reader wondering why the schema has
   `checkout_request_id`. One bullet in §1 "What changed" names the date and the prompt; the rest
   reads true. No strikethroughs in the plan.
2. **"M-Pesa" stays as the user-facing word** (removal decision 7). Listers still pay with M-Pesa —
   through Paystack. What goes is Daraja, STK Push, the Query API, C2B, the Paybill fallback and
   Safaricom as a processor.
3. **`src/app/subscription-policy/page.tsx` is added to the scope the owner approved.** It was not
   in the original prompt. It is the same defect as the privacy page and worse for a payer: it
   tells them to pay by a phone prompt or Paybill, neither of which exists, and offers a Paybill
   recovery path for money that would now have nowhere to go. Shipping the privacy fix while
   leaving published payment instructions wrong is not a defensible half-measure.
4. **The privacy notice stops claiming we collect the payer's M-Pesa number**, because
   `insertCardPayment` proves we do not; it says Paystack collects it on its own page, and that
   payments made before 2026-12-24 do carry the M-Pesa phone and receipt we collected then and keep
   with the payment records for `PAYMENT_RECORD_YEARS`. Under-claiming here would be as wrong as
   over-claiming: those older rows exist.
5. **The host is named as Cloudflare, and Vercel is dropped from the processor list.** The apex is
   the only address users are given and it is served by Cloudflare Workers. **This assumes the old
   Vercel deployment is taken down or left unreachable** — if it stays reachable to users, Vercel is
   still a processor and goes back on the list. Flagged for the owner below; the edit as written
   takes the Cloudflare-only line.
6. **Data location is stated honestly, not simplified.** Cloudflare serves from its global network;
   Neon holds the database and files in Frankfurt. The existing "(servers in Frankfurt, Germany)"
   parenthetical moves to where it is true and does not follow the host.
7. **`LEGAL_LAST_UPDATED` is bumped to 2026-12-25.** The text changed, and the constant is what the
   pages show. It is shared, so all legal pages will read the new date; that is correct, since they
   are one document set, and all remain drafts (`effectiveDate` stays `null`). The Draft notice and
   the operator-review requirement are untouched — this slice does not set a page in force.
8. **`CARD_UNAVAILABLE_MESSAGE` is renamed to `PAYMENT_UNAVAILABLE_MESSAGE`.** With one gateway, a
   constant named "card" that also covers M-Pesa failures misleads the next maintainer. It is one
   export with three references in its own file. The folder stays `src/lib/card/` — renaming it is
   a bigger, separate change.
9. **New string: "Payments are unavailable right now. Try again in a few minutes."** It must not
   name a second method (there is none) and must not blame the payer. Both codes keep the same
   message: the difference between "no key configured" and "Paystack did not answer" is for the
   logs, not the payer.
10. **Phase statuses, the "Where things stand" note and the Maps rows in the plan are left alone.**
    They are stale too, but that is a different correction and mixing them makes the diff
    unreadable. Flagged below.
11. **The §15 launch checklist stays unticked.** Only the wording of the payment boxes changes.

## Files likely to change

- `docs/implementation-plan-v2.md` — §1 (intro line, "What changed" bullet, new amendment bullet),
  §2 (Payments row, Testing row, privileged-keys paragraph), §4 (payment flow, payment security,
  billing rules; the lapse table and verification rules are unchanged), §6 (constraints line,
  `payments` row), §7 (two roadmap scope cells), §9 (Phase 1 goal, billing bullets, exit
  criterion), §10 (the verification payment line), §12 (the forged-callback and rate-limit test
  bullets, the "Payments go-live" block, the goal sentence), §13 (auto-renewal, annual plans),
  §14 (payments, localization, testing-data rows), §15 (four billing boxes, one authentication box,
  one operations box), §16 (the renewal row).
- `docs/OPERATIONS.md` — §4 "Restore from backup" step 5, §7 "Not monitored yet" payment bullet,
  §8 the end-to-end suite paragraph, the go-live sentence in §2 "Payment webhooks".
- `src/app/privacy/page.tsx` — the "Payments" collection entry, the rate-limit sentence, the
  processor `Cards` list.
- `src/app/subscription-policy/page.tsx` — the "Paying and renewing" bullets, the Paybill recovery
  bullet, the refund-request bullet.
- `src/lib/legal.ts` — `LEGAL_LAST_UPDATED`.
- `src/lib/card/start-card-payment.ts` — the constant's name and its text.

Nothing else. No schema, route, job or test-behaviour change.

## Implementation requirements

**Plan**

1. §4's payment flow reads, in order: the lister picks a plan or the verification add-on; the
   server checks eligibility and plan-change rules and creates a pending payment and invoice with
   the price read from the `plans` table; Paystack Initialize is called after that transaction
   commits, in KES, amount in the smallest unit, channels `card` and `mobile_money`; the browser
   goes to Paystack's hosted page, where the payer chooses M-Pesa or a card and card details never
   reach us; Paystack returns the payer to the billing return page, which polls while the webhook
   arrives separately; every webhook is checked against its signature over the raw bytes and the
   published IP allowlist, then confirmed with Verify before anything is acted on; one transaction
   marks the payment paid, extends the subscription by one period and restores any paused listings
   or badge; the lister gets an on-screen confirmation, an emailed receipt and an SMS if enabled.
2. Replace the Paybill fallback paragraph with the three real fallbacks: `payment-checks` re-runs
   Verify after 15 minutes, the nightly `reconciliation` job follows up, and a billing admin can
   record an off-platform payment against the invoice. Say plainly that confirmation can be late but
   is not missed.
3. §4 payment security keeps, explicitly: signature over raw bytes, published IP allowlist and
   Verify, all three; the gateway reference is unique so a repeated webhook changes nothing;
   amounts and plan ids never come from the browser; an amount mismatch is flagged, never
   activated; every webhook, verify result and status change recorded in `payment_events`
   (append-only); nightly reconciliation with the previous day's totals for a hand check against
   Paystack's settlement report; payment starts rate-limited per user.
4. After the edit, a case-insensitive grep of the plan for `daraja`, `stk`, `paybill`, `safaricom`,
   `c2b`, `ratiba`, `checkoutrequestid` and `passkey` returns **nothing**, and `m-pesa` survives
   only where it means the method a payer chooses, an explicitly labelled legacy column, or a dated
   note.

**Runbook**

5. Restore step 5: payments made between the restore point and now exist at **Paystack** and not in
   the database — run `reconciliation`, then compare the Paystack dashboard's transactions for the
   gap against the `payments` rows and record what is missing in admin billing. One clause for rows
   predating 2026-12-24, whose receipt is on the M-Pesa statement.
6. §7: replace the payment bullet — the `payment_webhooks` check has covered stalls and refusals
   since 2026-12-25 (§1 and §2); what is still unmonitored is Paystack's own settlement and payout
   failures, visible only in their dashboard. The "clear the sandbox billing rows at go-live"
   sentence moves to the go-live wording in §2 "Payment webhooks".
7. §8: the e2e server runs with **no Paystack key**, so hosted checkout is off and the suite settles
   its open invoice the way an off-platform payment is settled — a billing admin records it. Drop
   "the M-Pesa simulator".

**Published copy**

8. `privacy` → "What we collect" → Payments: what we hold is amounts, invoice numbers, receipts,
   the payment reference and which method was used; Paystack takes the payment on its own page, so
   the card number and the M-Pesa number paid from never reach us, and from a card we keep only the
   brand and last 4 digits; payments made before 2026-12-24 also hold the M-Pesa phone number and
   receipt collected then, kept with the payment records.
9. `privacy` → the rate-limit sentence says **payment webhooks** record the sender's IP address.
10. `privacy` → processors: **Cloudflare** hosts and serves the website; **Neon** holds the database
    and file storage, including photos and verification documents, in Frankfurt, Germany; Upstash,
    Resend and Africa's Talking keep their current wording; **Paystack** takes payments and shows
    the payment page where the payer pays by M-Pesa or card. The Safaricom card is removed and the
    Vercel card is removed (decision 5).
11. `subscription-policy` → "Paying and renewing": pay with M-Pesa or a card on Paystack's payment
    page; we never see the card number or the M-Pesa PIN. Every payment is confirmed with Paystack
    before it counts, and the receipt still carries invoice number, plan, period and amount. The
    other two bullets (period length, manual renewal and reminders) are unchanged.
12. `subscription-policy` → the Paybill recovery bullet becomes the true one: if money left the
    payer's account and the plan did not update, our own checks confirm it within minutes; if it
    still has not, contact billing with the invoice number and a billing admin matches it. The
    refund bullet asks for the invoice number or the payment reference, not an M-Pesa receipt.
13. `src/lib/legal.ts`: `LEGAL_LAST_UPDATED = "2026-12-25"`. `LEGAL.effectiveDate` stays `null`.
14. `start-card-payment.ts`: rename the export to `PAYMENT_UNAVAILABLE_MESSAGE`, text "Payments are
    unavailable right now. Try again in a few minutes.", both codes still mapping to it. Update the
    two `MESSAGES` entries and the module's doc comment if it names M-Pesa as a fallback.
15. Keep each document's voice. Do not renumber sections, reflow unrelated paragraphs, restructure
    the legal pages, or touch a line that does not concern payments or the host.

## Security requirements

- No secret, key, token, dashboard URL, bank or payout detail enters any of these files.
- Do not weaken a documented control while rewording it. The signature **over the raw bytes**, the
  IP allowlist, the Verify confirmation, the unique gateway reference, append-only
  `payment_events`, server-side prices and "an amount mismatch is flagged, never activated" must
  each survive the plan rewrite explicitly — they are `AGENTS.md` §6 rules.
- The public copy must not promise more privacy than the code delivers, or less: we really do not
  receive card numbers or the payer's M-Pesa number, and we really do still hold pre-2026-12-24
  M-Pesa phone numbers and receipts.
- The new error message must not leak which failure occurred (missing key versus gateway error);
  that distinction stays in the server log.
- No change to what any page renders for an unauthenticated visitor beyond the text itself.

## Acceptance criteria

1. `grep -rniE "daraja|stk|paybill|safaricom|c2b|ratiba|checkoutrequestid|passkey" docs/implementation-plan-v2.md`
   returns nothing.
2. Every surviving `m-pesa` in the plan is the method a payer picks, a legacy column, or a dated
   note.
3. Plan §4 describes hosted checkout, both channels, the return-page poll, the webhook's three
   checks, the single confirming transaction and the three fallbacks, and matches the code named
   under "Existing code inspected".
4. Plan §15's billing boxes name Paystack live keys, the webhook URL, the signature and IP
   allowlist, Verify confirmation and idempotency; every box is still unticked.
5. Runbook §7 no longer claims the stall check "has to be designed"; §4 step 5 and §8 read true; the
   cutover log and "Required provider updates" are **unchanged** in the diff.
6. `grep -rniE "daraja|safaricom|paybill|stk" src/app/privacy src/app/subscription-policy` returns
   nothing.
7. No page claims we collect the payer's M-Pesa number for a current payment; no page names Vercel
   as the host; Paystack is described as taking payments by M-Pesa and card.
8. `grep -rn "CARD_UNAVAILABLE_MESSAGE" src/` returns nothing, and no user-facing string anywhere
   offers M-Pesa as an alternative to a failed payment start.
9. Both legal pages still show the Draft notice and now read "Last updated 25 December 2026".
10. `npm run typecheck`, `npm run lint` and `npm test` pass.
11. `git diff --stat` touches exactly the six files listed above.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test` (the constant rename and the legal-page edits are the parts that can break a test;
  integration tests skip without `TEST_DATABASE_URL`)
- `npm run build` — yes this time: `src/app/privacy`, `src/app/subscription-policy`,
  `src/lib/legal.ts` and a `src/lib/card` module are server modules in the build.
- The greps in acceptance criteria 1, 2, 6 and 8, and `git diff --stat`.

## Manual test steps

1. `npm run dev`, then open `http://localhost:3000/privacy` — read "What we collect" → Payments and
   the processor list: Cloudflare, Neon, Upstash, Paystack, Resend, Africa's Talking, no Safaricom,
   no Vercel. The Draft notice is still there and the date reads 25 December 2026.
2. Open `http://localhost:3000/subscription-policy` → "Paying and renewing" and "Wrong, duplicate or
   missing payments": no phone prompt, no Paybill, no Safaricom.
3. Open `http://localhost:3000/terms` — confirm it shows the same new "Last updated" date and is
   otherwise untouched.
4. See the new error message without a gateway: with `PAYSTACK_SECRET_KEY` unset in `.env.local`,
   restart `npm run dev`, sign in as a lister, go to `/pricing` → pick a plan → press Pay. The page
   shows "Payments are unavailable right now. Try again in a few minutes." Put the key back
   afterwards.
5. `git diff docs/implementation-plan-v2.md` — read §4 top to bottom against
   `src/lib/card/start-card-payment.ts`, `webhook.ts` and `settle-card.ts`.
6. `git diff docs/OPERATIONS.md` — four places moved; the cutover log untouched.
7. Read `AGENTS.md` §6 against plan §4 "Payment security": every rule in §6 is specified in §4.

## Found but out of scope

Still-wrong things this slice does not touch, worst-first:

1. **`unmatched_paybill` still runs** as one of the seven nightly `reconciliation` checks
   (`src/lib/jobs/reconciliation.ts`, `src/db/queries/reconciliation.ts`), and admin's dashboard
   still shows an "Unmatched Paybill" stat card (`src/app/admin/page.tsx:33`), though the removal
   prompt retired the check. It can only ever match pre-removal events, so it is a tile nobody can
   act on. Needs a decision — retire the check and the tile, or relabel both as historical — and
   that decision touches a job, a query and admin UI, not copy.
2. **`docs/OPERATIONS.md` §5 "Rotate a secret"** routes every rotation through "Vercel → Project →
   Environment Variables" and "deploy from Git", while the site has run on Cloudflare Workers since
   2026-12-24. Not a Paystack problem; the `PAYSTACK_SECRET_KEY` row inherits it. Same for the
   restore section's "point the app at it … in Vercel".
3. **Stale comments**: `e2e/support/env.ts:96` ("M-Pesa simulator: no Daraja credentials"),
   `e2e/journey.spec.ts:141` ("M-Pesa (simulated)"), and an orphaned comment in
   `src/app/account/billing/checkout/page.tsx:24` describing a phone field that no longer exists.
4. **Plan staleness beyond payments**: §7's statuses still read "Phase 1 · Next", §1's "Where things
   stand" still points at propertyhub-phase0.zip, and §2 still lists Vercel as the host and a Maps
   provider test that Phase 3 dropped.
5. **`src/app/admin/billing/*`** keeps its M-Pesa receipt fields and Paybill views. That is correct
   by removal decision 2 (history stays readable) and decision 6 (manual payments unaffected), but
   the "record a payment" screen's copy assumes an M-Pesa statement and could name Paystack too.
