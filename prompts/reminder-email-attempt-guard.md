# Reminders must not spend their attempts on an unusable email sender

## Goal

Stop a configuration fault from silently consuming a reminder's or a notification's retry budget.
Today, when email cannot be sent at all — no `RESEND_API_KEY` / `EMAIL_FROM`, or Resend refusing
our sender — each run still claims the row, counts an attempt and records `failed`. After three
such runs the row is permanently `failed` and nothing re-sends it when the configuration is fixed.
A lister can therefore reach the end of the 3-day grace with no warning and have listings paused.

The rule this prompt installs: **an attempt is spent only when a message actually reached Resend
and Resend took responsibility for it.** A send that never left the building is not an attempt.

This is dated work. Both reminder jobs open Postgres before the email step, so while the Neon
allowance is exhausted they return 500 and burn nothing. From the first successful run after the
allowance resets on **2027-01-01**, every due reminder starts spending its three attempts against a
sender Resend will reject (the sending domain was skipped by owner decision on 2026-12-24,
`docs/OPERATIONS.md` provider step 7). The guard has to be deployed before that date, or the
window it protects is already gone.

## References read

- `AGENTS.md` §5 (layer separation), §6 (lapse: 3-day grace, then paused), §8 (server-only keys,
  typed errors, no personal data in logs), §9 (checks), §10 (small functions, explicit types).
- `docs/implementation-plan-v2.md` §4 (subscriptions and the grace window), §12 and §15 (launch
  checklist: "Renewal reminders sent by email").
- `docs/OPERATIONS.md` — provider step 7 (the Resend skip and exactly what it breaks) and §7
  "Not monitored yet" (email delivery is unmonitored).
- `prompts/s9-jobs.md` decisions 7–10 (reminder bookkeeping), `prompts/s13-verification-lifecycle.md`
  decision 8, `prompts/s16-notifications.md` decisions 1–5 (delivery bookkeeping and backoff).
- Installed `resend@6.35.0` types: `RESEND_ERROR_CODE_KEY` in
  `node_modules/resend/dist/index.d.mts:124` — the authoritative list of error codes for this
  version. The implementation reads that union, not any remembered list.

## Existing code inspected

- `src/lib/email/send.ts` — `createTransport` returns a Resend sender when both settings are
  present; in production without them it throws `EmailNotConfiguredError`; in development it prints
  to the console. A Resend rejection is flattened to `new Error("Resend rejected the email: " +
  error.name)`, so the code is in the message only and nothing downstream can classify it.
- `src/db/queries/reminders.ts` — `claimReminder` inserts a `pending` row, or re-claims a `failed`
  row with `attempts + 1` while `attempts < REMINDER_MAX_ATTEMPTS`; `finishReminder` writes the
  terminal status. `REMINDER_MAX_ATTEMPTS = 3` (`src/db/queries/jobs.ts:69`).
- `src/db/queries/verification-lifecycle.ts:153` — `claimVerificationReminder` /
  `finishVerificationReminder`: the same shape over `verification_reminders`.
- `src/db/queries/notification-deliveries.ts` — `claimDelivery` (insert only),
  `reclaimDelivery` (`attempts + 1`, after `RETRY_BACKOFF_MIN` backoff), `finishDelivery`,
  `retryableDeliveries`, `nextRetryableDeliveryAt` (the wake gate reads this, and `retryable` is
  deliberately mirrored there — any change must keep the two in step).
- `src/lib/jobs/renewal-reminders.ts:84` `deliver`, and `src/lib/jobs/verification-lifecycle.ts:47`
  — claim, send, finish. `sendEmails` already swallows the per-recipient error and reports
  `{ status: "failed", error }` when no recipient was reached.
- `src/lib/jobs/notifications.ts` — `sendDueAlerts` and `retryDeliveries`; send sites at
  `src/lib/notifications/message-alerts.ts:38` and `src/lib/billing/receipts.ts:74`.
- `src/lib/jobs/review-reminders.ts:44` — the digest, which `jobs-admin.ts:123` marks
  `willRetry: false`: one unusable send loses a digest outright.
- `src/lib/jobs/types.ts` (`JobDeps`) and `src/lib/jobs/app-deps.ts` — where `email` is supplied;
  `src/lib/billing/app-deps.ts:14` builds the one shared transport.
- `sendSms` (`src/lib/jobs/renewal-reminders.ts:63`) already models this correctly: a
  `not_configured` result is `skipped`, never `failed`. The email path is the odd one out.

## Decisions and assumptions

1. **Two unavailability shapes, one predicate.** `EmailNotConfiguredError` (nothing was attempted)
   and a Resend refusal of the *sender or the credential* (nothing recipient-specific) both mean
   "this message could not have been sent whoever it was addressed to". A single predicate,
   `isEmailUnavailable(error)`, answers for both.
2. **Classify from a typed error, not a string.** Add `EmailUnavailableError` as the base,
   `EmailNotConfiguredError extends` it, and a new `EmailSenderUnavailableError extends` it carrying
   Resend's `code`. The Resend branch throws the latter when the code is in the unavailable set and
   a plain `Error` otherwise. The set, taken from the installed `RESEND_ERROR_CODE_KEY` union and
   typed against it so a future `resend` bump fails the typecheck rather than drifting:
   `missing_api_key`, `invalid_api_key`, `restricted_api_key`, `invalid_access`,
   `invalid_from_address`, `validation_error`, `security_error`, `monthly_quota_exceeded`,
   `daily_quota_exceeded`, `rate_limit_exceeded`. Everything else — `invalid_attachment`,
   `missing_required_field`, `not_found`, `application_error`, `internal_server_error` and the
   idempotency codes — stays a normal failure that spends an attempt.
   `validation_error` is the one that matters most here: it is what Resend returns for an
   unverified sending domain. It can also mean a genuinely bad payload, and treating that as
   unavailable costs at most one extra attempt per run inside the due window, which is the safer
   way to be wrong.
3. **Don't claim what you cannot send.** `JobDeps` gains `emailReady: boolean`, set from the same
   two settings `createTransport` reads. When it is false the reminder, verification-lifecycle,
   notification and review-digest jobs do their query work, then return `status: "ok"` with an
   `emailUnavailable` count and **claim nothing**. No row is written, no attempt is spent, and the
   first run after the configuration is fixed picks every still-due reminder up untouched.
4. **Mid-run detection releases the claim and stops the run from claiming more.** `emailReady` is
   true but Resend refuses: the row has already been claimed, so undo the claim, mark the run
   unavailable, and skip the remaining rows in that run (counting them as `emailUnavailable`)
   rather than claiming each one to fail it.
   - Reminders and verification reminders: `releaseReminder` / `releaseVerificationReminder`
     **delete** the `pending` row. `reminderCandidates` re-enumerates a due reminder on every run,
     so deleting restores "not yet attempted" exactly, and a parallel run can only re-create the
     row and fail the same way — it cannot double-send, because release is reachable only when
     nothing was sent.
   - Notification deliveries: deleting is wrong, because there the row *is* the queue — a message
     alert or receipt is enqueued by an event that has passed and nothing would re-enumerate it.
     `releaseDelivery` therefore writes `status: 'failed'`, `lastError: 'email_unavailable'`,
     `updatedAt: now` and `attempts: greatest(attempts - 1, 0)`, so the row keeps its full budget
     and becomes retryable after the usual backoff. The rollback is honest: the attempt it undoes
     never reached Resend.
5. **A migration is deliberately avoided.** A new `deferred` status would read better in the admin
   view, but `npm run db:migrate` cannot run while Neon is over quota, which would put the fix's
   deploy behind the very date it exists to beat. Release-and-rollback needs no schema change and
   works the moment it ships. If a `deferred` status is wanted later it can be added on top.
6. **SMS, sign-in email and password reset are out of scope.** SMS already handles
   `not_configured`. Password reset and email change are fire-and-forget by design
   (`src/lib/auth-config.ts`, so response timing cannot reveal whether an account exists) and have
   no attempt budget to protect; `docs/OPERATIONS.md` already records that they arrive never while
   the sender is unverified.
7. **No new ops check.** The job summaries carry `emailUnavailable` and each job logs one line, which
   is enough to see it in the QStash/Worker logs. Adding an `email` check to
   `/api/health/ops/<token>` is a reasonable follow-up, not part of this slice.
8. **Counting.** `emailUnavailable` is a count, never a status: the jobs still return
   `status: "ok"`, because an unusable sender is not a failed run and must not make QStash retry.

## Files likely to change

- `src/lib/email/send.ts` — `EmailUnavailableError`, `EmailSenderUnavailableError`,
  `isEmailUnavailable`, the typed unavailable-code set, `emailConfigured({ resendApiKey, emailFrom })`.
- `src/lib/jobs/types.ts` — `emailReady: boolean` on `JobDeps`.
- `src/lib/jobs/app-deps.ts`, `src/lib/billing/app-deps.ts` — supply it from the one transport's settings.
- `src/db/queries/reminders.ts` — `releaseReminder`.
- `src/db/queries/verification-lifecycle.ts` — `releaseVerificationReminder`.
- `src/db/queries/notification-deliveries.ts` — `releaseDelivery`.
- `src/lib/jobs/renewal-reminders.ts`, `src/lib/jobs/verification-lifecycle.ts`,
  `src/lib/jobs/notifications.ts`, `src/lib/jobs/review-reminders.ts` — the pre-flight skip, the
  mid-run release and the counters.
- Tests: `src/lib/email/email.test.ts`, and unit tests for each touched job.
- `docs/OPERATIONS.md` — provider step 7 and §7, recording that the attempt budget is now guarded
  and that verifying the domain is still what makes mail arrive.

## Implementation requirements

- No `any`; typed errors only; the unavailable-code set typed as `readonly RESEND_ERROR_CODE_KEY[]`
  (or a `satisfies` over it) so a `resend` upgrade that renames a code fails `npm run typecheck`.
- `isEmailUnavailable` is the only classifier; no job re-tests error names or messages.
- Each job checks `deps.emailReady` once, before its first claim, and the mid-run flag is per run,
  not per process.
- Keep `retryable` in `notification-deliveries.ts` and `nextRetryableDeliveryAt` in step: a released
  row must be visible to both, so the wake gate still schedules a run for it.
- Release is reachable only on the no-send path. Assert that in the code's shape, not just in a
  comment: `releaseDelivery` and the two `release*Reminder` functions update or delete only rows
  still in `pending`.
- Small functions, explicit return types, `server-only` kept on every query module.

## Security requirements

- No credential, API key, address or phone number in any new log line or `lastError` value.
  `lastError` takes fixed tokens (`email_unavailable`) or a Resend code, never a message that could
  carry an address. Recipients stay masked with `maskEmail` / `maskPhone`.
- `isEmailUnavailable` and `emailConfigured` read settings only through `getServerEnv()`; the new
  code stays server-only and no part of it is imported by a client component.
- An unusable sender must not change what a visitor or lister can see or do: no entitlement, badge
  or listing status moves because of it. The guard only declines to spend an attempt.

## Acceptance criteria

1. With email unconfigured in production, a `renewal-reminders` run writes **no** `billing_reminders`
   row, returns `status: "ok"` with `emailUnavailable` equal to the number of due channels, and
   leaves any existing row's `attempts` unchanged.
2. Configure email after that run: the next run sends the same still-due reminders and they arrive —
   the window was not lost.
3. Resend refusing with `validation_error` mid-run leaves the claimed reminder row deleted (not
   `failed`), does not advance `attempts`, and the run stops claiming further rows.
4. The same three hold for `verification-lifecycle` reminders.
5. A refused `message_alert` or `payment_receipt` keeps its full attempt budget: `attempts` is not
   advanced past where it stood before the claim, the row is retryable after the normal backoff, and
   `nextRetryableDeliveryAt` still reports it.
6. A genuine per-recipient failure (`internal_server_error`, a bad address) still spends an attempt
   and still reaches three-strikes `failed` — the guard narrows nothing else.
7. The review digest is skipped, not consumed, when email is unusable.
8. No job returns a non-ok status because email is unusable, so QStash does not retry for it.
9. `npm run typecheck`, `npm run lint` and `npm test` pass.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build` (server modules and job routes are touched)
- `npm run test:integration` — **expected to be unavailable**: it needs `TEST_DATABASE_URL` on the
  Neon test branch, and the allowance is exhausted (a direct query returns HTTP 402 as of
  2026-12-25). Say so rather than claiming it passed, and run it once the allowance resets. The unit
  tests must therefore carry the proof of every acceptance criterion on their own.

## Manual test steps

Local, against the dev branch, with `npm run dev` running and its terminal visible.

1. **Unconfigured.** Leave `RESEND_API_KEY` and `EMAIL_FROM` empty in `.env.local`, and set
   `NODE_ENV=production` for the one command so the transport refuses instead of printing:
   `npm run jobs:run -- renewal-reminders`. Expect `status: ok`, an `emailUnavailable` count, and
   `select count(*) from billing_reminders` unchanged from before the run.
2. **Recovery.** Put a working `RESEND_API_KEY` and a verified `EMAIL_FROM` in `.env.local`, re-run
   the same command, and confirm the reminders send and the rows land as `sent` with `attempts = 0`.
3. **Refused sender.** Set `EMAIL_FROM` to an address on an unverified domain, re-run, and confirm
   the row is absent afterwards (released, not `failed`) and the log shows the release once, not
   once per candidate.
4. **Normal failure is unchanged.** Point `EMAIL_FROM` at a verified domain and send to an address
   Resend rejects per-recipient; confirm the row goes `failed` with `attempts` advancing on each of
   three runs and then stops being re-claimed.
5. **Deliveries.** Repeat steps 1 and 3 with `npm run jobs:run -- notifications` against a pending
   message alert; confirm `attempts` does not advance and the row reappears in
   `retryableDeliveries` after the backoff.
6. Read back `select status, attempts, last_error from billing_reminders order by updated_at desc
   limit 10;` after each step; no row should ever carry an address in `last_error`.

Nothing here touches production, Paystack or the production Neon branch.
