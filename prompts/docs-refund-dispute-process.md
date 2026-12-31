# Write the refund, credit and dispute process for billing admins

## Goal

Close the launch-checklist line "Refund, credit and dispute process documented"
(`docs/implementation-plan-v2.md` §15, and §12 "Refund and dispute process written down for
billing admins"). The admin actions and the audit log exist; the written process does not.

Write one document a billing admin can follow without reading code: how a request reaches them,
which outcome to choose (activate, credit, refund, close, decline), the exact clicks in our admin
and in the Paystack dashboard, what to record, and what to tell the lister. It must match what the
code actually does today, and say plainly where the app cannot do something yet.

Docs only. No code, schema or published-page changes.

## References read

- `AGENTS.md` — §1 source order, §2 workflow, §6 payments, verified badge and lapse rules, §8
  security (admin billing actions need `billing_admin` or `platform_admin` and go to
  `billing_audit_log`; no personal data in logs).
- `docs/implementation-plan-v2.md` — §4 payments and entitlements, §12 Payments go-live, §15
  launch checklist, §16 "Rejected verification: refunded or credited".
- `docs/OPERATIONS.md` — §2 "Payment webhooks" and "Flagged payments" (the only current admin
  guidance: three lines).
- `src/app/subscription-policy/page.tsx` — the published promises the process must honour:
  started periods are not refunded, except a declined verification review or a payment taken in
  error (wrong amount, duplicate); a declined review's fee is credited as days, or the billing team
  contacts the lister about a refund when that isn't possible; requests come through the request
  form ("Billing or refund question"); a reply within `BILLING_RESPONSE_WORKING_DAYS` (2) working
  days (`src/lib/legal.ts`).
- Paystack help centre, read 2026-12-31: "Initiating and completing a refund" (dashboard steps;
  full or partial; 3 to 10 working days to arrive; transaction fees are not returned; refunds come
  out of the pending payout first; a 1-year refund and dispute window from 15 October 2026;
  "Needs Attention" refunds) and "How to resolve chargebacks" (Disputes page; accept or decline
  with evidence; insufficient evidence is auto-accepted; a missed deadline auto-accepts and cannot
  be reversed; Nigeria's deadline is 16 hours; no Kenya figure is published, so the doc says to
  read the due date on the dispute itself).

## Existing code inspected

- `src/lib/billing/admin-actions.ts` — the admin actions and their refusals:
  - **Activate** a flagged payment: only flags `missing_receipt` and `callback_query_mismatch`, and
    never a card payment. Runs the normal confirmation.
  - **Record refund** of a flagged payment: the money goes back *outside* the app first; this
    records it (reference, amount, reason) and sets the payment `refunded`. The refund can't exceed
    the paid amount.
  - **Close, no money kept**: a duplicate record, or nothing arrived. Payment becomes `failed`.
  - **Convert to credit**: only flags `invoice_not_open` and `amount_mismatch`, with a known paid
    amount, on a plan that is active or in grace. Days = floor(30 × paid ÷ plan price), at most 365;
    0 days is refused ("refund instead").
  - **Goodwill credit**: 1 to 30 days on an active or in-grace subscription, with a reason.
  - Paybill actions (apply, record, refund): pre-2026-12-24 M-Pesa money only.
  - Every action is one transaction and writes `billing_audit_log` (actor, action, reason, amounts,
    reference) and `payment_events`.
- `src/lib/billing/credit.ts` — the day formula, `MAX_GOODWILL_CREDIT_DAYS = 30`,
  `MAX_CREDIT_DAYS = 365`, credit only on an active or in-grace plan.
- `src/lib/verification/decisions.ts` — rejecting a paid review credits the fee as listing-plan
  days once, inside the rejection; it is skipped (and the skip is audited with its cause) when there
  is no payment, the listing plan is inactive, or the fee is worth under a day. A re-review is never
  paid for, so it is never credited.
- `src/lib/payments/confirm.ts` — the five flag reasons.
- `src/lib/card/webhook.ts` — acts only on `charge.success` with our `VPKC-` reference; nothing in
  the app reacts to a dispute or refund event.
- `src/app/admin/billing/actions.ts` — `ADMIN_ROLES` (`platform_admin`, `billing_admin`) on every
  billing action.
- `src/app/admin/data-requests/page.tsx` — where request-form messages land, billing ones
  included. The page requires `platform_admin`; the close note is shown to the user.

## Decisions and assumptions

1. **Where it lives:** a new `docs/BILLING_PROCESS.md`, written for billing admins, not engineers.
   `docs/OPERATIONS.md` "Flagged payments" links to it rather than repeating it, and the plan's §15
   line is ticked with a pointer to it (§12's bullet is left as the requirement it is).
2. **Decision table first.** The doc opens with "which case is this?" and maps each case to one
   action, so an admin doesn't read the whole page to handle a duplicate.
3. **Paystack first, then our admin.** For any refund, the money goes back in the Paystack
   dashboard first and the app records it afterwards with Paystack's refund reference, because
   our "Record refund" moves no money. The doc says this in bold.
4. **Credit before refund where policy allows.** Money that bought nothing on a live plan becomes
   days (cheaper for us: Paystack keeps its fee on a refund), but the lister may still ask for a
   refund for a payment taken in error, and gets it.
5. **Policy limits are stated as rules, not judgement:** a started period isn't refunded; the two
   exceptions are a declined verification review and a payment taken in error. Anything else is a
   goodwill credit (up to 30 days) or a decline with a reason, and goes to the owner if the lister
   pushes back.
6. **Gaps stated honestly, not built.** Three things the app can't do today; the doc gives the
   manual workaround for each and lists them under "Known gaps" so they can become slices:
   - **G1:** billing requests land on `/admin/data-requests`, which only a `platform_admin` can
     open. Until that changes, a platform admin reads them and passes billing ones on.
   - **G2:** "Record refund" only works on a flagged payment. Refunding a *confirmed* payment (a
     declined review whose credit was skipped, a duplicate that confirmed, the KES 1 go-live test)
     can only be done in Paystack; the app keeps the payment `confirmed` and the plan active. The
     record goes in the request's close note and a dated line in the doc's refund log table (no
     card or phone numbers).
   - **G3:** disputes are handled only in the Paystack dashboard; the app doesn't see them. Losing
     one leaves the plan active, and there is no admin action to shorten it.
7. **Shared Paystack account.** The account is shared with FitConnect (`OPERATIONS.md` "Payment
   webhooks"). The doc warns that refunds come out of the shared pending payout, and that the
   Paystack dispute-email setting decides who hears about a dispute: the owner should confirm it
   reaches someone who handles ours.
8. **Deadlines:** our own promise is a reply within 2 working days. For a dispute, the doc says
   to respond the same day and to treat the due date on the dispute as final, without quoting a
   Kenyan hour count Paystack doesn't publish.
9. **Privacy:** close notes are shown to the user and the audit reason is kept; neither may hold
   card digits, full phone numbers or ID documents. Evidence uploaded to Paystack for a dispute
   holds only that transaction.
10. **Not legal or tax advice:** VAT on refunds and credit notes is part of the open eTIMS item;
    the doc points to it and doesn't decide it.

## Files likely to change

- `docs/BILLING_PROCESS.md` — new.
- `docs/OPERATIONS.md` — "Flagged payments": one line linking to the new doc.
- `docs/implementation-plan-v2.md` — §15: tick "Refund, credit and dispute process documented",
  naming the doc and the three known gaps.

## Implementation requirements

`docs/BILLING_PROCESS.md`, in this order:

1. **Who and when.** Roles that can act (`billing_admin`, `platform_admin`); where work arrives
   (Billing → Flagged payments, checked weekly and after any payment alert; billing requests on the
   request page; Paystack dispute emails); the 2-working-day reply promise.
2. **Which case is this?** A table: case → what you do → where. Rows: paid but not activated with
   a missing receipt or query mismatch (Activate); paid the wrong amount or an already-paid invoice
   (Credit, or Refund if asked or the plan has lapsed); paid twice (Refund the extra one, or Credit);
   a duplicate record where no extra money arrived (Close); declined verification review (credited
   automatically; refund only if the credit was skipped); a lister who wants a started period back
   (decline under the policy, or goodwill credit); a chargeback (Disputes in Paystack); something
   that fits none (ask the owner).
3. **Before any action:** find the payment by invoice number or `VPKC-` reference in admin, then
   the same reference in Paystack → Transactions; compare amount, status and date; check the
   lister's plan state.
4. **Step-by-step for each action:** Activate, Credit, Refund (Paystack steps, then Record refund
   with Paystack's refund reference; what to do with a "Needs Attention" refund), Close, Goodwill
   credit, and the declined-review case. Each says what the lister sees and what is recorded.
5. **Disputes (chargebacks):** where they appear; respond the same day; accept when we didn't
   deliver (the plan and badge stay, so say what to do about it under G3); decline with evidence
   (invoice with the lister's name, amount, date, `VPKC-` reference, the plan and period, and proof
   of use such as listings published in that period), only that transaction's details; a missed
   deadline cannot be undone.
6. **Telling the lister:** short reply templates for refunded, credited, declined under policy, and
   dispute received. Plain words, invoice number, no card or phone digits.
7. **Records:** what the audit log holds automatically; for G2 refunds, the refund log table
   (date, invoice, Paystack refund reference, amount, reason, admin); never personal data.
8. **Known gaps:** G1 to G3 with today's workaround each.
9. **Open items:** eTIMS and VAT on refunds and credits (launch checklist); the shared Paystack
   account's dispute email.

Plain language, short sentences, "you" for the admin. Amounts in KSh. No code identifiers in the
steps except the reference prefix and screen names; one "for engineers" line per gap naming the
code is fine.

## Security requirements

- No secrets, keys, real lister names, emails, phone numbers or real references in the doc.
- The doc must not suggest any workaround that grants entitlement without a confirmed payment
  (for example, editing rows in the database). Credits only extend a paid, live period, as the code
  enforces.

## Acceptance criteria

1. `docs/BILLING_PROCESS.md` exists and covers sections 1 to 9 above.
2. Every action, limit and refusal in it matches `admin-actions.ts`, `credit.ts` and
   `decisions.ts` (30-day goodwill cap, 365-day credit cap, the day formula, which flags allow which
   action, active-or-grace only).
3. Every promise in it matches `/subscription-policy` (exceptions, 2 working days, request form).
4. The Paystack steps match the help-centre pages read on 2026-12-31, with that date stated.
5. G1, G2 and G3 are stated as gaps with workarounds; nothing in the doc claims the app does them.
6. `OPERATIONS.md` "Flagged payments" links to the doc; plan §15 line is ticked with a pointer.
7. `grep -nE "[0-9]{9,}|@[a-z]+\.(com|co\.ke)" docs/BILLING_PROCESS.md` finds no phone numbers or
   real emails (the support address excepted if used).

## Checks to run

Docs only, so the code checks can't be affected. Run `npm run lint` once anyway, because ESLint
runs over the whole repository, plus the grep in criterion 7 and `git diff --stat`. `typecheck`,
`test` and `build` are not needed.

## Exact manual test steps (after implementation)

1. Read `docs/BILLING_PROCESS.md` as if you were a new billing admin: for each row of "Which case
   is this?", you can find the screen and finish the case without asking anyone.
2. Open admin → Billing → a flagged payment on dev (or the seeded data) and check that the buttons
   and refusal messages the doc describes are the ones on screen.
3. After the Neon reset, use it for the KES 1 go-live refund: refund in Paystack → Transactions →
   the `VPKC-` transaction → Refunds → New Refund, then add the line to the refund log table (G2,
   because that payment will be confirmed, not flagged).
4. Open `/subscription-policy` → "Refunds and disputes" and confirm the doc promises nothing more
   or less.
