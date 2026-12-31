# Docs: the Resend sending domain is live (2026-12-31)

## Goal

Bring `docs/OPERATIONS.md` and `docs/GO_LIVE_RUN_SHEET.md` up to date now that email is
configured. Both still say the Resend domain was skipped on 2026-12-24 and that no mail can be
sent. On 2026-12-31 the owner reversed that:

- `verifiedproperties.co.ke` was added to Resend (apex, region `eu-west-1`, open and click
  tracking off, sending only) and **verified** the same day.
- Four DNS-only records were added in the Cloudflare zone, each commented "Resend sending domain
  (eu-west-1), added 2026-12-31": TXT `resend._domainkey`, MX `send` →
  `feedback-smtp.eu-west-1.amazonses.com` (priority 10), TXT `send` →
  `v=spf1 include:amazonses.com ~all`, CNAME `rsend` → `send.forge.rmta.net`. No apex record was
  touched, so Cloudflare Email Routing for `support@` (apex MX `route1/2/3.mx.cloudflare.net`, apex
  SPF `include:_spf.mx.cloudflare.net`) is unchanged.
- The owner set `RESEND_API_KEY` (a sending-only key) and `EMAIL_FROM`
  (`VerifiedPropertiesKE <no-reply@verifiedproperties.co.ke>`) on the Worker with
  `npx wrangler secret put … --name verified-properties-ke`. Each created a "Secret Change"
  deployment at 12:10 UTC; `wrangler secret list` shows both names.
- A test email sent through Resend from `no-reply@verifiedproperties.co.ke` to the owner's inbox
  was **delivered** (12:12 UTC). That proves the domain sends; it does not prove the Worker's key,
  because the site cannot complete a password reset while Neon is over quota. The first
  end-to-end check is on the 2027-01-01 run.

Docs only. No code, schema, data, DNS or provider changes.

## References read

- `AGENTS.md` §2 (prompt before work), §8 (no secrets in docs), §9 (checks).
- `docs/OPERATIONS.md` — the cutover summary (around line 100), Google sign-in notes (line ~398),
  "Required provider updates before cutover" step 1 ("Still absent" line ~434) and step 7
  (lines 527–577), §7 "Not monitored yet" (line ~931).
- `docs/GO_LIVE_RUN_SHEET.md` — step 7 "Expect this: no receipt email", "Still blocking a public
  launch after today" item 1.
- Memory: the owner's 2026-12-24 skip, the 2026-12-25 attempt guard
  (`prompts/reminder-email-attempt-guard.md`).

## Existing code inspected

- `src/lib/email/send.ts` — `createTransport` needs both values; `emailReady` is now true in
  production, so the sending jobs claim work again.
- `src/lib/auth-config.ts` — `requireEmailVerification: false`, `sendOnSignUp: true`: new
  password sign-ups now get a verification email (not required to use the site); reset and email
  change are fire-and-forget.
- `src/lib/card/settle-card.ts` → `receiptAfterConfirm`; `src/lib/jobs/notifications.ts` retries
  failed receipts. So the KES 1 payment should now produce a receipt email.

## Decisions and assumptions

1. **Keep the history, mark it superseded.** Step 7's "Skipped by owner decision, 2026-12-24" text
   stays as a record but is shortened and headed **Done 2026-12-31**, the same way steps 1–6 are
   written. The consequences list ("password reset never arrives", "reminders burn retries") moves
   into past tense in one or two sentences; the attempt-guard paragraph stays, because it still
   explains why nothing was lost apart from reminders whose due window passed while mail was off.
2. **No key values, ids or the owner's address in the docs.** Record the sender, the record names
   and types, the region and the dates. The Resend domain id and the API key stay out.
3. **Free plan noted as a limit.** One line: the Resend account is on the free plan (100 emails a
   day, 3,000 a month, shared with the owner's other projects), and this was its third and last
   free domain. Upgrading is the fix if daily volume nears 100.
4. **Run sheet gains a check, not a new numbered step.** The password-reset test becomes a short
   step **5a** (between the photo upload and Google sign-in) so the existing step numbers and their
   cross-references (step 6 account, step 7 payment) don't move. Step 7's "Expect this" becomes
   "a receipt email from no-reply@…", with what to do if it doesn't arrive.
5. **"Still blocking" list:** item 1 (Resend) is removed and the rest renumbered. Add nothing new.
6. **§7 "Not monitored yet"** keeps the email bullet, reworded: mail is on, but nothing alerts on
   bounces or failures yet; Resend's bounce/complaint webhooks and an `email` ops check remain the
   follow-ups.

## Files likely to change

- `docs/OPERATIONS.md`
- `docs/GO_LIVE_RUN_SHEET.md`

## Implementation requirements

`docs/OPERATIONS.md`:
1. Cutover summary (~line 106): replace "the Resend sending domain (step 7) was skipped… mail
   cannot be sent at all" with: skipped on 2026-12-24, done on 2026-12-31 (see step 7).
2. Google sign-in note (~line 398): "While no mail is sent, most password accounts are
   unverified" → accounts made before 2026-12-31 are mostly unverified; new password sign-ups get a
   verification email.
3. Provider step 1 (~line 434): replace "**Still absent**: `RESEND_API_KEY` and `EMAIL_FROM`…" with
   "set on 2026-12-31 (step 7)".
4. Provider step 7 (lines 527–577): rewrite as **Done 2026-12-31** with: domain, region, tracking
   off, the four record names/types and that they are DNS-only and leave `support@` routing alone;
   the two Worker secrets and the sender string; the delivered test email and that the end-to-end
   proof is the run sheet's step 5a. Then a short "History" paragraph: skipped 2026-12-24, what it
   cost while off (reset and email change silently undelivered; reminders whose window passed were
   not sent), the 2026-12-25 guard. Keep the `emailUnavailable` note, reworded: seeing it now means
   the key or sender stopped working. Keep the Better Auth paragraph as it is. Add the free-plan
   line.
5. §7 "Not monitored yet" (~line 931): reword per decision 6.

`docs/GO_LIVE_RUN_SHEET.md`:
1. Add step **5a. Password reset email** — **Who:** You. **Do:** private window →
   `/forgot-password` (use the real route name from `src/app`) → your own account's email.
   **Pass:** the email arrives within a minute from `VerifiedPropertiesKE
   <no-reply@verifiedproperties.co.ke>` and its link opens the reset page; Resend → Emails shows it
   *Delivered*. **If it fails:** nothing in Resend → the Worker didn't send (Claude checks the
   Worker log for `EmailNotConfiguredError` / `Resend refused the sender`); in Resend but not in the
   inbox → check spam, mark Not spam. Doesn't block the payment. **Result:** ______
2. Section 0: nothing to add unless step 5a needs it (it doesn't; your own inbox is enough).
3. Step 7 "Expect this": a receipt email to the test account's address, normally within a minute,
   retried by the `notifications` job if the first send fails.
4. "Still blocking" list: remove item 1, renumber 2–8 to 1–7.

## Security requirements

- No API key, Resend domain id, Cloudflare record id or personal email address in either doc.
- Nothing is run against production while writing; docs only.

## Acceptance criteria

- `grep -n -i "skipped\|no mail\|mail is off\|Still absent" docs/OPERATIONS.md docs/GO_LIVE_RUN_SHEET.md`
  returns only the deliberate "History" sentence in step 7.
- Step 7 reads as done, with the date, the records and the secrets.
- The run sheet has step 5a and step 7 expects a receipt; step numbers 1–9 are unchanged.
- `grep -n "re_\|mungaidenis" docs/` returns nothing new.

## Checks to run

Docs only, so no typecheck or build is needed. Run `npm run lint` (Markdown isn't linted, but it
confirms nothing else moved) and `git diff --stat` to confirm only the two docs changed.

## Manual test steps after implementation

1. Open `docs/OPERATIONS.md`, find "7. Verify the sending domain": it says **Done 2026-12-31**.
2. Open `docs/GO_LIVE_RUN_SHEET.md`: step 5a is there, step 7 expects a receipt email, and the
   "Still blocking" list no longer starts with Resend.
3. Tomorrow, run step 5a and fill in its Result line.
