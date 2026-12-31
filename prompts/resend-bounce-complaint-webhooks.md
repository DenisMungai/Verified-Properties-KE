# Resend bounce and complaint webhooks

## Goal

Record every hard bounce and spam complaint Resend reports for VerifiedPropertiesKE mail, and
alert the owner through the existing UptimeRobot ops monitor when they cross a threshold. This
closes the "Email delivery" gap in `docs/OPERATIONS.md` §7 ("nothing alerts when it stops or
bounces").

Owner decision (2026-12-31): **record and alert**. Not in scope: flagging a user's email as
unreachable, changing what we send or to whom (Resend already suppresses bounced and complained
addresses on its own), opens, clicks or deliveries.

## References read

- `AGENTS.md` §5 layers, §8 (Zod, typed errors, no secrets or personal data in logs), §7 (run
  `db:generate` after a schema change), §9 checks.
- Resend skill: `references/webhooks.md` in the `resend` plugin (Svix headers `svix-id`,
  `svix-timestamp`, `svix-signature`; verify on the raw body; retries on non-2xx; payloads carry
  metadata only). The account's webhooks are **account-wide**: one endpoint receives events for
  every domain in the account (`fitconnect.co.ke`, `send.prettyflyliving.com` and ours).
- Resend pricing (read 2026-12-31): the free plan lists no webhook-endpoint count (Pro: 5). The
  account has **0 webhooks** today. If the free plan refuses an endpoint, that is reported to the
  owner, not worked around.
- `docs/OPERATIONS.md` §1 ops checks table (lines ~645–650), "Payment webhooks", §7 "Not monitored
  yet", the secrets rotation table (~line 900), the Neon branch table (~line 199).
- `node_modules/next/dist/docs/` — the Route Handlers guide, read again before writing the route.

## Existing code inspected

- `resend@6.35.0` exposes `resend.webhooks.verify({ payload, headers, webhookSecret })`, which
  returns a typed `WebhookEventPayload` and throws on a bad signature. Its bundled
  `standardwebhooks` dependency does the Svix check, so no new package is needed.
  `EmailBouncedEvent.data` = `BaseEmailEventData` (`email_id`, `from`, `to[]`, `subject`, …) plus
  `bounce: { type, subType, message }`; `EmailComplainedEvent.data` = `BaseEmailEventData`.
- `src/lib/payments/body.ts` — `readRawBody` (32 KB cap, 400/413). Reused for the raw bytes.
- `src/lib/card/webhook.ts` + `src/app/api/payments/card/webhook/route.ts` — the pattern to follow:
  verify first on raw bytes, acknowledge another app's events with 200 and never store them,
  thin route.
- `src/lib/monitoring/rules.ts` — pure `evaluateOps`, `CheckName`, `DATABASE_DOWN`, `opsBody`;
  `src/db/queries/ops-health.ts` — `readWebhookStats` with a single counting query;
  `src/app/api/health/ops/[token]/route.ts` — gathers inputs, logs a `[ops] … fail` line.
- `src/db/schema.ts` `payment_events` and `drizzle/0002_billing.sql` — append-only via the
  `reject_audit_log_change()` trigger function from `0001`, hand-written below the generated SQL.
- `src/lib/email/send.ts` — `maskEmail` for logs; `src/lib/env.ts` — optional string env vars.
- `src/proxy.ts` matcher is `/account/*`, `/admin/*` only, so a new `/api/...` route is untouched.

## Decisions and assumptions

1. **Route:** `POST /api/email/webhook`. The URL registered in Resend is
   `https://verifiedproperties.co.ke/api/email/webhook`, events `email.bounced` and
   `email.complained` only (fewer writes on the Free Neon plan).
2. **Order in the handler:** no secret configured → 404 (like the card webhook with no deps);
   read raw body (`readRawBody`) → `resend.webhooks.verify` on the exact text → 401 on failure;
   unknown event type → 200, not stored; **foreign sender** (the `from` address's domain is not
   the domain of `EMAIL_FROM`) → 200, logged as `[email] webhook ignored: other domain`, never
   stored, because it carries another project's recipients; ours → insert, 200.
3. **Our domain comes from `EMAIL_FROM`**, not a constant: the part after `@` in the address
   inside `<…>` (or the bare address), lower-cased. If `EMAIL_FROM` is unset, nothing is ours, so
   every event is acknowledged and dropped.
4. **What a row holds — no personal data.** Table `email_events`, append-only:
   `id` uuid, `webhook_id` text **unique** (the `svix-id`, so Resend's retries and duplicates are
   inserted once: `on conflict do nothing`), `event_type` text (`bounced` | `complained`,
   check-constrained), `bounce_type` text null (`Permanent`, `Transient`, `Undetermined` as Resend
   sends them), `bounce_sub_type` text null, `resend_email_id` text, `recipient_masked` text
   (`maskEmail`, first recipient), `subject` text (our own template subjects, no personal data —
   capped at 200 chars), `occurred_at` timestamptz (the event's `created_at`), `created_at`.
   No user id and no full address, so the rows survive account deletion with nothing to erase,
   and append-only does not conflict with data-protection requests. The bounce `message` is not
   stored (it can quote the full address); the `resend_email_id` finds the full detail in Resend's
   dashboard when someone investigates.
5. **Append-only by trigger**, reusing `reject_audit_log_change()`, written below the generated SQL
   in the new migration like `0002`. Index on `(created_at)` for the ops read.
6. **The ops check: `email_delivery`.** Window `EMAIL_EVENT_WINDOW_MS` = 3 hours (the monitor runs
   hourly, so one event keeps the check red for at least two runs and UptimeRobot alerts, then it
   clears on its own instead of holding the monitor Down for a day and masking other failures).
   Fails when, in the window, there is **at least 1 complaint** or **at least 3 permanent
   bounces** (`EMAIL_MAX_COMPLAINTS` = 0, `EMAIL_MAX_HARD_BOUNCES` = 2, both exported constants).
   Transient bounces are recorded but never fail the check. Rationale: at the free plan's 100/day
   ceiling, 3 hard bounces in 3 hours is far above Resend's 4% bounce guidance, and any complaint
   matters at our volume. The body adds `email: { complaints, hardBounces }` only when it fails.
   `DATABASE_DOWN` gets `email_delivery: "ok"` (unknown), like the other checks.
7. **Logs:** `[email] bounce type=Permanent sub=General to=w•••@example.com` and
   `[email] complaint to=w•••@example.com`; the ops route adds
   `[ops] email_delivery fail complaints=… hardBounces=…`. No subject, id or full address in logs.
8. **New env var `RESEND_WEBHOOK_SECRET`** (`whsec_…`), optional in `env.ts`, server-only, in
   `.env.example` with a placeholder, a Worker secret in production. The owner creates the webhook
   in the Resend dashboard and types the secret straight into `wrangler secret put`, so it never
   passes through a chat or the repository.
9. **Deploy order matters.** The ops check reads `email_events`; if the code reaches production
   before the migration, the ops query fails and the monitor reports `database: fail`. So:
   migrate dev and test, then **production** (`DATABASE_URL_UNPOOLED` for `br-mute-star`), then
   push. Production's database is over quota until 2027-01-01, so the production migration and the
   push wait for the reset. The commit can be made today; the push waits. The migration is
   additive (one new table, one index, one trigger) and touches no existing table.
10. **No rate limit on the route.** Unsigned requests are refused before any database work, and a
    signed body can only come from Resend; this matches the card webhook.

## Files likely to change

- `src/db/schema.ts` — `emailEvents` table.
- `drizzle/0016_<generated>.sql` + `drizzle/meta/*` — generated, plus the hand-written trigger.
- `src/db/queries/email-events.ts` — `recordEmailEvent`, `readEmailDeliveryStats`.
- `src/lib/email/webhook.ts` — `handleEmailWebhook` (verify, filter, map, record) and the pure
  helpers `senderDomain(emailFrom)` / `isOurSender(from, domain)`.
- `src/lib/email/webhook.test.ts` — unit tests.
- `src/app/api/email/webhook/route.ts` — thin `POST`.
- `src/lib/monitoring/rules.ts` + `rules.test.ts` — `email_delivery` check.
- `src/db/queries/ops-health.ts` (or the new queries file) and `src/app/api/health/ops/[token]/route.ts`
  — pass the new reader in, log the fail line.
- `src/lib/env.ts`, `.env.example` — `RESEND_WEBHOOK_SECRET`.
- `docs/OPERATIONS.md` — ops checks table row and a short `email_delivery` runbook, §7 bullet
  narrowed, secrets rotation row for `RESEND_WEBHOOK_SECRET`, provider step 7 pointer.

## Implementation requirements

1. Schema + `npm run db:generate`; append the trigger by hand to the generated file; apply to dev
   (`npm run db:migrate`) and to the test branch.
2. `handleEmailWebhook(deps, request)` with `deps = { db, webhookSecret, emailFrom, resend }` or
   `null`; returns `{ status }`. Zod is not needed for the envelope (the SDK types it after
   verification), but the handler narrows on `type` and reads only the fields in decision 4.
3. The route stays under ~20 lines: build deps from `getServerEnv()`, call the handler, return
   `new Response(null, { status })`. No `runtime` export (AGENTS.md).
4. `readEmailDeliveryStats(db, now)` is one query counting complaints and permanent bounces with
   `created_at >= now - window`; `runOpsChecks` reads it alongside the other two in `Promise.all`.
5. Tests (Vitest, no network): bad signature → 401 and nothing recorded; missing secret → 404;
   other domain → 200 and nothing recorded; bounce and complaint → recorded with masked recipient
   and no full address anywhere in the row; unknown event → 200 not recorded; `senderDomain`
   handles `Name <a@b.c>`, bare `a@b.c`, mixed case and unset. Rules: 0 events ok; 1 complaint
   fails; 2 hard bounces ok; 3 fail; transient bounces never fail; `opsBody` includes `email` only
   on failure; `DATABASE_DOWN` lists `email_delivery: "ok"`. Signatures in tests are produced with
   the SDK's own `standardwebhooks` signer and a throwaway `whsec_` test secret.
6. An integration test (`*.integration.test.ts`, skipped without `TEST_DATABASE_URL`): insert, the
   duplicate `webhook_id` is ignored, `update` and `delete` raise.

## Security requirements

- Signature verified on the raw body before parsing or any database access; a failed check
  returns 401 without detail.
- Another project's events are never stored or logged beyond the "other domain" line.
- No full address, bounce message, API key or webhook secret in rows, logs or docs.
- `RESEND_WEBHOOK_SECRET` is server-only and never reaches the client bundle.
- The table is append-only by trigger.

## Acceptance criteria

- A signed `email.bounced` for `@verifiedproperties.co.ke` adds one row; the same `svix-id` again
  adds none; a `fitconnect.co.ke` event adds none and returns 200.
- The ops route reports `email_delivery` and fails per decision 6.
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` pass;
  `npm run test:integration` passes once the test branch's compute is available.

## Checks to run

`npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run test:integration`
(reported as skipped or blocked if Neon's quota stops it).

## Manual test steps after implementation

Today (dev only):
1. `npm run db:migrate` (dev) and the test-branch migration.
2. `npm test`: the webhook tests sign real payloads with a test secret, so they cover the route
   end to end without Resend. (Resend can't deliver to `localhost`, so there is no live test
   before production.)

After the Neon reset (2027-01-01), in this order:
1. Claude (read-only first) confirms production is up; then you apply the migration to production
   (`DATABASE_URL_UNPOOLED` for production), and Claude confirms `email_events` exists.
2. Resend → **Webhooks → Add endpoint**: URL `https://verifiedproperties.co.ke/api/email/webhook`,
   events **email.bounced** and **email.complained** → create → copy the signing secret.
3. `npx wrangler secret put RESEND_WEBHOOK_SECRET --name verified-properties-ke`, paste it.
4. Push the commit to `main` (deploys the Worker).
5. Send two test emails from `no-reply@verifiedproperties.co.ke`: one to `bounced@resend.dev`, one to
   `complained@resend.dev` (Resend's simulators; they don't hurt the domain's reputation).
6. Within a minute: Resend → Webhooks → the endpoint shows two deliveries with **200**; the Worker
   log shows `[email] bounce type=Permanent …` and `[email] complaint …`; Claude confirms two rows
   in `email_events` (read-only).
7. Open `/api/health/ops/<token>`: `email_delivery` is `fail` with `complaints: 1` (the simulated
   complaint), and UptimeRobot alerts. It clears by itself about 3 hours later.
