# Refunds, credits and disputes: the billing admin process

For billing admins and platform admins. It says how to handle every money problem a lister can
have: which action to choose, where to click in our admin and in the Paystack dashboard, what to
record and what to tell the lister.

Written 2026-12-31 against the code on `main` and Paystack's help centre as it read that day.
Where the app can't do something yet, this page says so and gives the manual workaround (see
[Known gaps](#8-known-gaps)).

The rules here come from the published [subscription and refund policy](https://verifiedproperties.co.ke/subscription-policy).
If the two ever disagree, the published policy is what we promised: follow it and get this page fixed.

---

## 1. Who does this, and where work arrives

**Who can act:** anyone with the `billing_admin` or `platform_admin` role. Every action in
admin → **Billing** asks for a reason (10 to 500 characters) and is saved in the billing audit log
with your name. Write the reason for the next admin, not for yourself.

**Where work comes from:**

| Source | Where you see it | How often |
|---|---|---|
| A payment the system held back | Admin → **Billing** → "Flagged payments, oldest first" | Weekly, and after any payment alert |
| A lister asking for a refund, credit or explanation | The request form, "Billing or refund question" → admin → **Data requests** (see gap G1) | Daily on working days |
| A chargeback (a card holder disputing through their bank) | Paystack email, and Paystack dashboard → **Disputes** (see gap G3) | The same day it arrives |
| The nightly reconciliation report | Admin → **Billing** → "Nightly reconciliation", with checks such as "Invoices paid more than once" | Weekly |

**Our promise:** a billing admin replies to a billing request within **2 working days**. A
dispute can't wait that long: answer it the same day.

## 2. Which case is this?

Find the row first, then follow its steps in section 4.

| What happened | What you do | Where |
|---|---|---|
| M-Pesa paid, but no callback arrived, or the callback and query disagree (old M-Pesa payments only) | **Activate** | Admin → the flagged payment |
| Paid a different amount from the invoice ("Amount doesn't match the invoice") | **Turn into plan days**, or **Refund** if the lister asks or their plan has lapsed | Admin, then Paystack for a refund |
| Paid an invoice that was already paid or closed: usually a double payment ("Invoice was already paid or closed") | **Turn into plan days**, or **Refund** if the lister asks or their plan has lapsed | Admin, then Paystack for a refund |
| A second record of the same payment, and no extra money arrived ("Receipt already used by another payment") | **Close, no money kept** | Admin |
| Paid twice, and both payments **confirmed** (seen in the report "Invoices paid more than once") | **Refund** the extra one in Paystack, then log it by hand (gap G2) | Paystack, then the refund log below |
| Verification review declined | Nothing in most cases: the fee became listing-plan days automatically. If the audit shows the credit was **skipped**, refund it (gap G2) | Admin → Verification, then Paystack |
| Lister wants money back for a period that has started | **Decline** under the policy. A goodwill credit is allowed for something that was our fault | Reply to the request; admin for a credit |
| Our outage or mistake cost a lister listing time | **Goodwill credit** of up to 30 days | Admin → the payment → "Add a goodwill credit" |
| A chargeback | **Respond in Paystack** the same day (section 5) | Paystack → Disputes |
| None of these, or the lister disputes your answer | Ask the owner before you act | — |

**Credit or refund?** Money that bought nothing becomes plan days when the lister's plan is still
live, because Paystack keeps its processing fee on every refund. But a payment we took in error
(a wrong amount, a duplicate) is always refundable: if the lister asks for the money, refund it.

## 3. Before any action: check three things

1. **Find the payment in our admin.** Admin → **Billing** → "Find a payment": type the invoice
   number (`VPK` and 7 to 9 digits), the card reference (starts `VPKC-`), the lister's phone or an
   old M-Pesa receipt. Open the payment.
2. **Find the same payment in Paystack.** Paystack dashboard → **Transactions** → search the
   `VPKC-` reference. Compare amount, status and date with our page. If Paystack says it
   failed or never happened, no money arrived: don't refund or credit anything.
3. **Check the lister's plan.** On our payment page, "Subscription" shows **Active**, **In grace**,
   **Lapsed** or **Not paid yet**, and "Paid until". Credits only work on **Active** or **In grace**.

Also look at "Other payments on this invoice" and the "Event log": they often show the duplicate
straight away.

## 4. Step by step

### 4.1 Activate (old M-Pesa payments only)

For "M-Pesa says paid, but no callback arrived" or "Callback and M-Pesa query disagree". These come
only from M-Pesa payments made before 2026-12-24; card payments can't be activated by hand.

1. Find the receipt and amount on the M-Pesa statement.
2. On the flagged payment → **Activate**: enter "M-Pesa receipt" and "Amount paid (KES)" if the
   form asks, and a reason.
3. Click **Activate plan**.

The system refuses if the receipt or amount disagrees with what M-Pesa sent, the receipt is on
another payment, the invoice isn't open any more, or the amount isn't the invoice amount. Each
refusal tells you the next step (usually: refund or credit instead).

**The lister sees:** their plan paid, paused listings back up to the plan's limit, and a receipt.

### 4.2 Turn into plan days (credit from a payment)

For "Amount doesn't match the invoice" and "Invoice was already paid or closed".

1. On the flagged payment → **Turn into plan days**, add a reason, click **Add the days**.

How many days: 30 days for each full plan price paid, in proportion, rounded down, and never more
than 365. Example: KSh 1,500 paid on a KSh 3,000 plan = 15 days. The days are added to the end of
the paid period.

The system refuses when:
- the plan has lapsed ("Credits only extend a paid period"): **refund** instead, or ask the lister
  to renew first;
- the amount is worth less than one day: **refund** instead;
- we don't know how much was paid: **refund** instead.

**The lister sees:** a later "Paid until" date on their billing page. The payment shows
**Credited**.

### 4.3 Refund

**Paystack moves the money; our admin only records it. Always refund in Paystack first.**

In Paystack:
1. Paystack dashboard → **Transactions** → search the `VPKC-` reference → open it.
2. **Refunds** tab → **New Refund**.
3. Choose the full amount, or a partial amount you agreed with the lister. Never more than they paid.
4. Click **Confirm**, check the details, finish.
5. Copy the refund reference from the **Refunds** page.

Then in our admin, if the payment is **flagged**:
6. On the flagged payment → **Record refund**: "Refund reference" (from step 5), "Amount refunded
   (KES)" and a reason. Click **Record refund**. The payment shows **Refunded**.

If the payment is **confirmed** rather than flagged, our admin can't record it (gap G2): add a line
to the [refund log](#7-records) instead.

Things to know about Paystack refunds:
- The lister gets the money in **3 to 10 working days**. Paystack emails them and us.
- **Paystack keeps its transaction fee.** We refund the full amount the lister paid, so the fee is
  our cost.
- Refunds come out of the **pending payout** first. The Paystack account is shared with
  FitConnect, so a refund reduces the shared payout. If there isn't enough pending payout or
  balance, Paystack won't start the refund: tell the owner.
- Transactions older than **one year** can't be refunded.
- A refund marked **Needs Attention** on the Refunds page needs the lister's bank details. Ask the
  lister for them through the request reply, enter them in Paystack and click **Retry Refund**.
  Don't keep the bank details anywhere else.
- A started refund can't be relied on to be cancelled. Check the amount before you confirm.

### 4.4 Close, no money kept

For "Receipt already used by another payment", or a flagged payment where you've checked that no
money arrived.

1. On the flagged payment → **Close, no money kept**, add a reason, click **Close payment**.

Nothing changes on the plan. The payment shows **Failed**.

### 4.5 Goodwill credit

For listing time lost through our fault, such as an outage or a mistake we made.

1. Open any payment of that lister → "Subscription" → **Add a goodwill credit**.
2. Enter 1 to 30 days and a reason. Click **Add credit**.

The form only appears when the plan is **Active** or **In grace**; otherwise the page says
"Credits only extend a paid period, so none can be added now." It is days, never shillings: we don't give cash for
goodwill. More than 30 days needs the owner.

### 4.6 Declined verification review

When a reviewer declines a paid verification review, the system turns that fee into listing-plan
days by itself, once, using the same formula as 4.2. The review's audit shows either
"N days added to the listing plan" or why it was skipped:

| Skipped because | What you do |
|---|---|
| "the lister's listing plan isn't active" | Refund the fee in Paystack (4.3, steps 1 to 5) and add it to the refund log (gap G2) |
| "the fee is worth less than one day of the listing plan" | Refund it the same way |
| "no confirmed payment was found for this review" | Check Paystack. If there is a payment, refund it and tell the owner, because the review and payment should have matched |

A re-review (after "changes requested") is free, so there's nothing to credit or refund.

The policy promises that our billing team contacts the lister when the credit couldn't be made.
Do that within 2 working days of the decision, whether or not the lister wrote to us first.

### 4.7 Declining a refund request

The policy doesn't refund a paid period that has started, except a declined verification review
or a payment taken in error. When a request falls outside those:

1. Check it really is outside them: look for a double payment or wrong amount first.
2. Reply with the policy line and the reason (template in section 6). Offer a goodwill credit only
   if something was our fault.
3. If the lister pushes back, pass it to the owner. Don't refund outside the policy on your own.

## 5. Disputes (chargebacks)

A chargeback is a card holder asking their bank to reverse a payment. It isn't a refund request to
us, and our app never hears about it (gap G3). It only appears in Paystack: by email, and on
Paystack dashboard → **Disputes**.

**Answer the same day.** Paystack gives a short deadline; read the due date on the dispute itself.
If it passes without an answer, Paystack accepts the chargeback automatically, and that can't be
undone. Paystack doesn't publish a Kenyan figure; in Nigeria it is 16 hours.

On the dispute, click **Resolve dispute**, then:

**Accept** when we didn't deliver what was paid for: for example, the payment went through but
the plan never activated and we can't fix that. The full amount goes back to the card holder from
the payout. Paystack charges no penalty. Then fix our side by hand: the app still shows the payment
as paid and the plan active. Tell the owner, who decides whether the plan should stop early (there
is no admin button for that yet).

**Decline** when we did deliver: the plan was active for the period. Upload evidence, all at once,
because there may be no second chance:
- the invoice with the lister's name as on their account, the amount, the payment date and the
  `VPKC-` reference;
- the plan and the period it paid for;
- proof the lister used it, such as the listings they published in that period, with dates.

The evidence should cover this one transaction only. Crop out other listers and other payments.
Paystack says emails and chat messages alone aren't enough. If the evidence isn't enough, Paystack
accepts the chargeback for us.

Either way, write down the outcome in the [refund log](#7-records), with "chargeback" as the
reason.

**Who gets dispute emails:** Paystack sends them to the addresses under Settings → Contact →
Disputes email. The account is shared with FitConnect, so the owner should make sure that list
includes someone who handles ours.

## 6. Telling the lister

Reply through the request (the close note is shown to the lister) or by email from the support
address. Keep it short. Always name the invoice number. Never write card digits, full phone
numbers or bank details.

**Refunded**
> We've refunded KSh [amount] for invoice [VPK…]. Paystack has sent it back to the card or M-Pesa
> account you paid from; it usually arrives within 3 to 10 working days. If it hasn't arrived by
> then, reply here and we'll give you the refund reference for your bank.

**Turned into plan days**
> The extra KSh [amount] you paid on invoice [VPK…] is now [N] days on your plan. Your plan is now
> paid until [date]. If you'd rather have the money back, reply here and we'll refund it.

**Declined under the policy**
> We can't refund invoice [VPK…]: the period it paid for started on [date], and our subscription
> policy doesn't refund a started period except for a declined verification review or a payment
> taken in error. [If something was our fault: "We've added [N] days to your plan for [reason]."]

**Declined verification, refunded**
> Your verification review was declined, and we couldn't add the fee to your listing plan because
> [it has lapsed / the amount was too small]. We've refunded KSh [amount] for invoice [VPK…]; it
> usually arrives within 3 to 10 working days.

**Chargeback received** (only if the lister contacts us)
> Your bank has asked to reverse the payment for invoice [VPK…], and we've answered it through our
> payment provider. The bank makes the final decision. If this was a mistake, tell your bank you
> want to withdraw the dispute.

## 7. Records

**Kept automatically:** every Activate, credit, refund record, close and goodwill credit goes into
the billing audit log (who, when, action, amount, reference, your reason), and the payment's event
log. The audit is append-only: if you make a mistake, record a correcting action with a reason
that says so. Don't ask anyone to edit the database.

**Kept by hand: the refund log.** For anything our admin can't record (gaps G2 and G3): a refund of
a confirmed payment, a declined-review refund, a chargeback outcome. Add one line here, in this
file, through a pull request or by asking an engineer, the same day.

| Date | Invoice | Paystack reference | Amount (KSh) | What and why | Admin |
|---|---|---|---|---|---|
| _example_ 2027-01-02 | VPK0000000 | refund ref | 1 | Go-live test payment refunded | initials |

Nothing personal in either place: no names, phone numbers, emails, card digits or bank details.
The invoice number is enough to find the rest.

## 8. Known gaps

The app can't yet do these. Until it can, use the workaround.

**G1. Billing admins can't open billing requests.** Messages from the request form, including
"Billing or refund question", go to admin → **Data requests**, which only a platform admin can
open.
- Workaround: a platform admin checks Data requests every working day, passes billing ones to a
  billing admin, and closes the request with the billing admin's answer.
- For engineers: `src/app/admin/data-requests/page.tsx` requires `platform_admin`.

**G2. A confirmed payment can't be recorded as refunded.** **Record refund** only appears on a
flagged payment. After refunding a confirmed payment in Paystack (a double payment that both
confirmed, a declined-review fee whose credit was skipped, the go-live KES 1 test), our admin still
shows it **Confirmed** and the plan stays active for the period paid.
- Workaround: refund in Paystack, add the line to the refund log, and tell the lister. Leave the
  plan as it is unless the owner decides otherwise.
- For engineers: `refundFlaggedPayment` in `src/lib/billing/admin-actions.ts` locks only
  `flagged` payments.

**G3. The app never sees disputes, and can't stop a plan early.** Only a successful payment
(`charge.success`) changes anything in the app. A chargeback, accepted or lost, leaves the payment
**Confirmed** and the plan active.
- Workaround: handle it in Paystack (section 5), log it, and tell the owner, who decides whether
  that lister's plan should be stopped.
- For engineers: `src/lib/card/webhook.ts` settles `charge.success` only; there is no admin
  action that shortens a paid period.

## 9. Still open

- **eTIMS and VAT** on refunds and credits (whether a refund needs a credit note) waits for the
  accountant: launch checklist, "eTIMS and VAT treatment confirmed with an accountant". Until then,
  record every refund in Paystack and the refund log so the accountant has the full list.
- **Paystack dispute email** on the shared account: the owner confirms who receives it (section 5).
- This page is technical guidance, not legal or tax advice.
