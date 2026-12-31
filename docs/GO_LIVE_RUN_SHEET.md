# Go-live run sheet: 1 January 2027

For the owner, on the day production's database comes back after the Neon Free quota resets.
It turns the launch-checklist items that only waited for the database into one short run.
Work top to bottom and fill in the **Result** line of each step. Times are Nairobi time.

**Who:** **You** = you, in a browser, on your phone or in a provider dashboard (anything that
needs a secret or real money). **Claude** = a read-only check Claude can run for you in a session:
SQL through the Neon connector (only `select`), the Worker log, the webhook probe.

**Stop rule:** if step 1, 2 or 3 fails, stop. Don't make the payment. Steps 5 and 6 don't block
the payment.

**Keep it short.** Production is still on Neon's Free plan, which is why the site went down.
Every page load and job run uses the same monthly allowance, so run this once, don't leave
tabs auto-refreshing, and don't run the end-to-end suite against production.

---

## 0. Before you start

Have these open or to hand:

- [ ] The ops token (`OPS_HEALTH_TOKEN`, the one in your UptimeRobot monitor).
- [ ] Paystack dashboard, **Live** mode: Transactions page.
- [ ] Upstash console → QStash → Schedules.
- [ ] `https://verifiedproperties.co.ke/admin/billing` signed in as your admin account.
- [ ] Your phone for M-Pesa, with at least KES 1 (plus a card if you want to test one too).
- [ ] A second email or Google account for a fresh test lister (step 6 and 7).
- [ ] Neon console (project `falling-sky-58396938`) and Resend → **Webhooks**, for step 4a.
- [ ] A terminal in the project folder for the Worker log (Claude can run it):
      `npx wrangler tail verified-properties-ke`

The reset is expected at the start of 1 January UTC, which is 03:00 in Nairobi. Don't go by the
clock: step 1 decides.

---

## 1. The database is back (stop the run if this fails)

**Who:** You (Claude can run the same request if you paste the token into the session).

**Do:** open, or run:

```sh
curl -s https://verifiedproperties.co.ke/api/health/ops/<OPS_HEALTH_TOKEN>
```

Then open `https://verifiedproperties.co.ke/properties`.

`/api/health` alone proves nothing here: it answers `ok` without touching the database.

**Pass:** HTTP 200 with every check `ok`, or 503 where the **only** failing check is
`jobs_overdue` (jobs haven't run for ten days; it clears after step 2). `/properties` shows
listings, not "We couldn't load properties".

**If it fails:** `database: fail` means Neon hasn't reset yet. Wait an hour and try again. Neon
console → project `falling-sky-58396938` → Billing/Usage shows whether the compute allowance is
back. Any other failing check: stop and bring the body to a Claude session.

**Result:** ______

## 2. Background jobs are running again (stop the run if this fails)

**Who:** You.

**Do:**
1. Upstash → QStash → **Schedules**: every `vpk-<job>` schedule is there and not paused.
2. Wait for the next full hour, then open admin → **Jobs & emails** (`/admin/jobs`).

**Pass:** `grace-expiry` and `plan-changes` show a finished run at or after the hour.
`payment-checks` and `notifications` may show none yet: they skip quiet ticks and only write a
run when there is work, up to once an hour. Re-run the step 1 request: `jobs_overdue` is gone.

**Expect this:** `grace-expiry` pauses the listings of any plan that lapsed while the site was
down. That's the lapse rule working, not a fault.

**If it fails:** follow `OPERATIONS.md` → `jobs_overdue`. QStash **Logs** showing 401/403 means
the signing keys; 5xx means the route.

**Result:** ______

## 3. Read-only checks on production (stop the run if 3a is above 0)

**Who:** Claude (Neon connector, project `falling-sky-58396938`, branch `br-mute-star-b92vpkso`,
`select` only).

**3a. Were FitConnect's webhook events stored before the 2026-12-30 fix?**

```sql
select count(*) from payment_events
where event_type = 'card_webhook'
  and coalesce(payload->'data'->>'reference', '') !~ '^VPKC-';
```

**Pass:** `0`.
**If above 0:** stop and decide before going on. Those rows hold another business's customers'
names, emails and phones, in a table that can't be edited. Don't delete anything by hand; it needs
its own prompt and your decision.

**3b. Does production have every migration?**

```sql
select count(*) from drizzle.__drizzle_migrations;
```

**Pass:** `16`. The repo has 17 migrations, `0000` to `0016`. `0016_worried_warlock` (the
`email_events` table) was written on 31 December, while production was down, so it can't be there
yet. Step 4a applies it. `15` means `0015_search_trigram_indexes` is missing too. That's an index
swap that nothing depends on, and step 4a applies it along with `0016`. Any other number: stop and
bring it to a Claude session.

**3c. What do the plans cost?**

```sql
select code, version, name, price_kes, is_active from plans order by kind, price_kes;
```

**Pass:** an active `starter` at `1`. That is the plan the test buys. If Starter isn't KES 1,
stop: the test would charge real money.

**Result:** 3a ______ 3b ______ 3c ______

## 4. The live Paystack key is still loaded

**Who:** Claude.

**Do:** an unsigned request, which changes nothing:

```sh
curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "content-type: application/json" --data '{}' https://verifiedproperties.co.ke/api/payments/card/webhook
```

**Pass:** `401` (a test key would answer `404`).
**If it fails:** stop. Check the `PAYSTACK_SECRET_KEY` secret on the Worker.

**Result:** ______

## 4a. Migration 0016, then ship the email webhooks

**Who:** You run the migration and set the secret. Claude checks, and pushes when you say so.

Commit `7702c741` (Resend bounce and complaint webhooks) is on `main` locally but not pushed. The
new `email_delivery` health check reads the `email_events` table on every run. If the code goes
live before production has that table, `/api/health/ops/<token>` reports `database: fail` and
UptimeRobot alerts for nothing. So the order is: migrate, create the webhook and its secret, then
push. A push to `main` deploys the Worker.

**Do:**
1. Neon console → project `falling-sky-58396938` → branch `production` → **Connect**. Copy the
   **direct** connection string: pooling off, host `ep-summer-morning-b9otl4v9`, no `-pooler`. If
   the host is anything else, stop: it isn't production.
2. In a PowerShell terminal in the project folder, set it for this one command only (the
   process env beats `.env`, so no file changes):

   ```powershell
   $env:DATABASE_URL_UNPOOLED = "<production direct string>"; npm run db:migrate; Remove-Item Env:DATABASE_URL_UNPOOLED
   ```

   Don't paste the string into a Claude session.
3. Claude checks (read-only): `select count(*) from drizzle.__drizzle_migrations;` gives `17`,
   and `select to_regclass('public.email_events');` gives `email_events`.
4. Resend → **Webhooks** → **Add endpoint**: URL
   `https://verifiedproperties.co.ke/api/email/webhook`, events **email.bounced** and
   **email.complained** → create → copy the signing secret (`whsec_…`).
5. `npx wrangler secret put RESEND_WEBHOOK_SECRET --name verified-properties-ke`, then paste the
   secret.
6. Tell Claude to push `main`. Workers & Pages → `verified-properties-ke` → **Deployments** shows
   the new commit within a few minutes.
7. Re-run the step 1 request: every check is `ok`, `email_delivery` included.
8. Optional: Claude sends one email (Resend connector) from `no-reply@verifiedproperties.co.ke` to
   `bounced@resend.dev`. That's Resend's bounce simulator, and it doesn't hurt the domain's
   reputation. Within a minute,
   Resend → Webhooks → the endpoint shows a **200** delivery, the Worker log shows
   `[email] bounce type=Permanent …`, and Claude finds one row in `email_events`. One bounce
   doesn't fail the check (it fails at three in three hours). Skip the complaint simulator today:
   one complaint turns `email_delivery` red for about 3 hours, and that would hide a real alert
   during the run.

**If it fails:**
- The migration errors: don't push. Bring the output to a Claude session. The other steps don't
  depend on this one, so carry on from step 5.
- `email_delivery: fail` after the push with no simulator sent: bring the body to a Claude
  session.
- The endpoint shows 401s: `RESEND_WEBHOOK_SECRET` doesn't match the endpoint's signing secret.
  Set it again from step 5.
- The endpoint shows 404s: the Worker is missing `RESEND_WEBHOOK_SECRET` (or the Resend API key).
  Do step 5.

**Result:** Migrations ______ Webhook endpoint created: yes / no Pushed: yes / no
`email_delivery` ok: yes / no

## 5. A real photo upload on the live site

**Who:** You.

**Do:** sign in as yourself → **Account → Listings** → open one of your own listings → add one
photo (a phone photo is fine) → save → open the listing's public page.

**Pass:** the photo appears in the editor and on the public page, sharp, with no error.
**If it fails:** note the message and carry on with step 6; bring it to a Claude session. It
doesn't block the payment.

**Result:** ______

## 5a. A password reset email

**Who:** You. Claude can watch the Worker log.

Email has been configured since 31 December, but the site couldn't send one while the database was
down. This is its first real send.

**Do:** in a private window, `https://verifiedproperties.co.ke/forgot-password` → enter your own
account's email → submit.

**Pass:** within a minute an email arrives from `VerifiedPropertiesKE
<no-reply@verifiedproperties.co.ke>`, its link opens the reset page, and Resend → **Emails** shows
it as *Delivered*. You don't have to change your password: closing the page leaves it as it was.

**If it fails:**
- Nothing in Resend: the site didn't send. Claude checks the Worker log for
  `EmailNotConfiguredError` (a secret is missing) or `Resend refused the sender` (the key or the
  domain).
- In Resend but not in your inbox: look in Spam or Promotions and mark it **Not spam**.

It doesn't block the payment.

**Result:** ______

## 6. Google sign-in

**Who:** You.

**Do:** in a private window, `https://verifiedproperties.co.ke/sign-up` → **Continue with Google**
→ pick the second Google account.

**Pass:** you come back signed in, on the onboarding page. Keep this window: this new account
is the test lister for step 7.

**If it fails:**
- "Access blocked" or "app has not completed verification": the Google consent screen is still in
  **Testing**. Either add this account as a test user, or publish the consent screen (Google Cloud
  console → APIs & Services → OAuth consent screen → Publish app). Then try again.
- Any other error: note it, and make the step 7 account with email and password on `/sign-up`
  instead.

**Result:** ______ Consent screen: Testing / Published

## 7. The KES 1 payment

**Who:** You pay. Claude watches the Worker log.

Use the **fresh test account from step 6**, not your own. Your account most likely belongs to the
demo agency, whose plan is the KES 3 Agency plan, and a test there would touch the 100 demo
listings.

**Do:**
1. Claude starts `npx wrangler tail verified-properties-ke`.
2. In the step 6 window, finish onboarding as a lister.
3. **Account → Billing** → **Choose a plan** → **Starter (KSh 1)** → pay.
4. On Paystack's page choose **M-Pesa**, enter your number, approve the prompt on your phone.
5. You come back to our "Confirming your payment" page.

**Pass, all of these:**
- Our page says **"Payment received"**, and Billing shows Starter paid until 31 January.
- The Worker log shows `[card] webhook charge.success reference=VPKC-…` within a few seconds.
  This is the first real `charge.success`: it proves signature and IP checks on a real delivery.
- Paystack → Transactions shows the payment as **Success**, same `VPKC-` reference.
- Admin → **Billing** → find the invoice: the payment is **Confirmed**, not flagged.
- Write down the invoice number (`VPK…`) and the `VPKC-` reference here.

**Expect this:** a receipt email to the test account's address, normally within a minute. If the
first send fails, the `notifications` job retries it. A missing receipt doesn't fail the step, but
note it (step 5a tells you where to look).

**If it fails:**
- Paystack refuses KES 1 as below its minimum: stop, write the message down. Nothing was charged.
- Money left your phone but our page still says waiting: leave it 30 minutes. The `payment-checks`
  job confirms it through Paystack's Verify even without a webhook. If it's then **Flagged**, follow
  `BILLING_PROCESS.md`.
- No `charge.success` line but the payment confirmed: the webhook didn't reach us. Paystack → the
  transaction → webhook attempts shows our response code; see `OPERATIONS.md` → "Payment webhooks".
- The log shows only `webhook ignored: not our reference`: that's a FitConnect event, which is
  correct; keep watching for ours.

**Optional:** repeat steps 3 and 4 with a **card** on a second test account, to prove the card
path too.

**Result:** ______ Invoice ______ Reference ______ Webhook line seen: yes / no

## 8. Refund it

**Who:** You.

**Do:** follow `BILLING_PROCESS.md` §4.3, steps 1 to 5, in Paystack: Transactions → the `VPKC-`
transaction → **Refunds** → **New Refund** → full amount → **Confirm**. Copy the refund reference.

Then add a line to the **refund log** in `BILLING_PROCESS.md` §7 (or send it to Claude to add):
date, invoice, refund reference, KES 1, "Go-live test payment refunded", your initials.

**Expect this:** our admin keeps the payment **Confirmed** and the test plan stays paid. That's
gap G2 in `BILLING_PROCESS.md`, and harmless for a test account. Paystack keeps its fee.

**If it fails:** "insufficient pending payout": the refund is funded from the payout shared with
FitConnect. Try again after FitConnect's next payment, or ask Paystack support.

**Result:** ______ Refund reference ______

## 9. Day 2: reconciliation (2 January)

**Who:** You.

The `reconciliation` job runs at 01:00, so the first report that covers the test payment appears
early on 2 January.

**Do:**
1. Admin → **Billing** → **Nightly reconciliation**: "Confirmed on 1 Jan" lists the test payment
   (KES 1, card/M-Pesa through Paystack).
2. Its checks: note any count above 0. The old sandbox rows can show up in checks such as
   "Invoices paid more than once". Those are known and are cleared at launch (step 10).
3. Paystack → **Payouts** (settlements): the payout covering 1 January includes the KES 1 less
   Paystack's fee, and the refund is deducted.
4. The KES 1 is back on your M-Pesa (3 to 10 working days; it may take longer than 2 January).

**Pass:** the report and Paystack agree on the test payment, and no check points at it.

**Result:** ______

## 10. After the run

**Send the results to a Claude session**, which ticks these launch-checklist lines in
`docs/implementation-plan-v2.md` §15 if they passed:

| Step | Checklist line |
|---|---|
| 7 | Paystack live key set and a real test payment confirmed end to end |
| 7 | Webhooks checked against signature and IP allowlist: "confirm against a real delivery" |
| 9 | Nightly reconciliation running and checked |
| 5 | Image constraints: "one real photo upload on the Worker after the reset" |
| 5a | Email verification and password reset configured |
| 4a | Monitoring and alerts live: the `email_delivery` check is live |
| 4a, 5a | Production secrets set in hosting |

**Still blocking a public launch after today:**

1. **Real plan prices.** Production still sells the sandbox prices (KES 1 to 3). Real prices go in
   as a new plan version; old versions stay.
2. **Clear the sandbox billing rows**, on launch day, before the first real lister pays, so
   reconciliation and the webhook check judge only real money. `payment_events` is append-only,
   so it runs as a guarded one-off: `prompts/go-live-clear-sandbox-billing.md` (steps, decisions)
   and `npm run billing:clear-sandbox` (dry run first; archives, then deletes in one transaction).
   The demo agency's 100 listings depend on a test activation, so decide their fate at the same
   time.
3. **Move production off Neon's Free plan.** The quota ran out once and took the site down for
   ten days. It will happen again with real traffic.
4. **eTIMS and VAT**, confirmed with an accountant.
5. **Legal review** of the privacy notice, terms and refund policy against the Kenya Data
   Protection Act.
6. **Paystack dispute email** on the shared account reaches someone who handles ours
   (`BILLING_PROCESS.md` §5).
7. **Google consent screen published**, if step 6 found it in Testing.
8. **The test accounts** from steps 6 and 7 stay on production as ordinary users with a paid test
   plan. Leave them, or remove them with the sandbox clear-out (item 2).
