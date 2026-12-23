# Production cutover to verifiedproperties.co.ke

## Goal

Serve the live site from `https://verifiedproperties.co.ke` on the Cloudflare Worker, with the
Vercel project left deployed and domain-free as the emergency rollback target.

This is an **operations slice, not a code slice**. Almost every step changes a provider account
rather than this repository, and `docs/OPERATIONS.md` ("Required provider updates before cutover",
"Build, verify, cut over, and roll back") already prescribes them. This prompt exists to put them
in the order the verified state demands, to name the gates that must not be crossed early, and to
record what each step is expected to prove.

**Every numbered step needs the owner's explicit approval for that step.** Nothing here is done as
part of ordinary implementation work, and no step is batched with the next.

## References read

- `docs/OPERATIONS.md` — "Hosting: one Cloudflare origin", "State as of 2026-12-22", the free-tier
  ceilings table, "Runtime configuration", "Client IP behind Cloudflare", "Required provider
  updates before cutover", "Build, verify, cut over, and roll back", and section 1 (monitors).
  Corrected on 2026-12-23 with the live readings below.
- `docs/implementation-plan-v2.md` — launch checklist.
- `AGENTS.md` — sections 4 (stack), 6 (business rules), 8 (security), 9 (commands and checks).

## Existing code inspected

- `cloudflare.config.ts` — already declares `domains: ["verifiedproperties.co.ke"]` and
  `workersDev: true`, so the apex is applied on deploy and the smoke-test host stays alive.
- `src/lib/jobs/schedules.ts` — the intended crons, which QStash does not yet hold.
- `src/app/api/health/route.ts` — returns `{"status":"ok"}` unconditionally and opens no
  connection; commit `ee8414ed`. The old DB-pinging version is what the live Worker still runs.
- `src/app/api/health/ops/[token]/route.ts` — the checks behind the 60-minute ops monitor.
- `src/lib/client-ip.ts` — decides the trusted header per runtime from `navigator.userAgent`.
- `scripts/storage-cors.ts`, `scripts/jobs-schedule.ts` — the two operator scripts these steps run.
- `src/lib/storage/keys.ts`, `ingest.ts`, `encode-image.ts` — the upload path the CORS rule and the
  old-browser test exercise.

## Live state verified 2026-12-23

Read from the providers, not from the runbook. The runbook was corrected to match.

| Checked | Reading |
| --- | --- |
| Neon `falling-sky-58396938` | read-only `select` on `br-mute-star-b92vpkso` returns **HTTP 402 quota exceeded**; 396,619 compute-seconds = **110.2 CU-hours** of 100; `compute_last_active_at` **2026-12-21**; period ends **2027-01-01** |
| Vercel production | `e0e32dbb` READY, `/api/health` 200 `{"status":"ok"}`, `/properties` 200 from cache |
| Cloudflare zone `verifiedproperties.co.ke` | delegated (`bryce`/`meera.ns.cloudflare.com`), **0 DNS records**, SSL mode `full` |
| Worker custom domains | **none** |
| Worker `verified-properties-ke` | version `cd380a95`, deployed **2026-12-22 08:35 UTC**, workers.dev enabled, `/` and `/properties` 200, `/api/health` **503 `{"status":"down"}`** |
| Worker secrets | 25 set; **absent**: `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `RESEND_API_KEY`, `EMAIL_FROM` |
| QStash (eu) | 9 schedules, **all pointed at the Vercel URL**; `notifications` `*/5`, `payment-checks` `*/15`; 4 of 9 last ran `FAIL` |
| Upstash Redis | `verifiedpropertieske-prod` active |
| Resend | one verified domain, `send.prettyflyliving.com` — **another project's**; nothing for this one |
| Repository | `main` = `origin/main` = `cleanup-dedupe-scale` = `e0e32dbb`, tree clean |

## Decisions and assumptions

1. **The Neon quota is a hard gate, not a step.** Production's live data is down now — on Vercel
   too. Cached pages render, but sign-in, publishing, payments and every uncached query fail.
   Pointing the domain at either host today publishes a broken site under the brand. Nothing past
   step 1 runs until the allowance resets on **2027-01-01** or the plan is upgraded. *Assumption:
   the owner waits for the reset rather than paying; if they upgrade, the gate opens sooner and
   the order below is unchanged.*
2. **Re-pushing the QStash schedules comes before the reset, not after the cutover.** The widened
   crons (`notifications` `*/15`, `payment-checks` `*/30`) exist only in
   `src/lib/jobs/schedules.ts`; QStash still runs the pre-fix intervals that exhausted the
   allowance. If the reset arrives with `*/5` still live, the allowance is spent again within
   weeks. This is the one step worth doing while the database is still down, because it is what
   makes the reset last.
3. **The Worker must be rebuilt before anything else on Cloudflare is trusted.** The deployed
   bundle is from 2026-12-22 08:35 and predates the browser-encoding change (`d1f30310`), the
   OpenNext removal (`c1b9dd88`) and the CORS script (`e0e32dbb`). Its 503 on `/api/health` comes
   from the pre-2026-12-18 route that pinged the database; the current route never opens a
   connection. Until it is rebuilt, no smoke test on workers.dev says anything about current code.
4. **Resend needs its own DNS records in the same zone.** Adding and verifying a sending domain
   under `verifiedproperties.co.ke` means MX/TXT/DKIM records. Add them in the same sitting as the
   cutover records so the zone is written once, not twice.
5. **Order within the zone**: sending-domain records and the `www` record may be added before
   cutover and are harmless on their own. The **apex record is the cutover** — it is the last
   thing added and the only irreversible-feeling one, though rollback is just repointing it.
6. **No code changes are expected.** If a step turns out to need one, stop, and raise it as its own
   slice rather than amending a provider step into a code change.
7. **`NEXT_PUBLIC_*` is baked at build time.** `NEXT_PUBLIC_APP_URL` must be set before the build
   that gets deployed, not after. Any later change to it means another build and deploy.
8. **Rollback is repointing the apex at Vercel**, and it is an emergency path, not a resting
   state: Hobby does not permit serving this site's paying traffic. Fix forward and return.

## Files likely to change

Few, and none of them application code:

- `docs/OPERATIONS.md` — record each completed step, the readings it produced, and the date.
- `prompts/production-cutover.md` (this file) — an "Amendments during implementation" section for
  anything that turns out differently.
- No change expected in `src/`, `cloudflare.config.ts` (it already declares
  `domains: ["verifiedproperties.co.ke"]`), `vercel.json`, or the schema.

## Implementation requirements

Each step: ask for approval, do the one step, record the reading it produced, stop.

1. **Neon allowance.** Confirm with the owner: wait for 2027-01-01, or upgrade. Then prove the
   database answers — a read-only `select 1` on `br-mute-star-b92vpkso` returning a row, and
   `compute_last_active_at` moving. **Gate: no step below runs until this returns a row.**
2. **QStash schedules** (may run before step 1 completes).
   `npm run jobs:schedule -- --base-url https://verifiedproperties.co.ke`, then
   `npm run jobs:schedule -- --list`. Expect all nine on the apex, `notifications` `*/15`,
   `payment-checks` `*/30`, and a message count near 197/day rather than 437. They will keep
   failing until step 1 and the deploy are done; that is expected, and the `FAIL` states must
   clear by step 10.
3. **Worker secrets.** Add `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `RESEND_API_KEY`
   and `EMAIL_FROM`. Set `NEXT_PUBLIC_APP_URL` and `MPESA_CALLBACK_BASE_URL` to
   `https://verifiedproperties.co.ke`. Never on a command line or in a file in this checkout;
   never printed. Re-list the secret names afterwards and expect 29.
4. **Storage CORS on production.** With that branch's credential exported for the one command:
   `npm run storage:cors -- --list`, check the endpoint names
   `br-mute-star-b92vpkso`, then
   `npm run storage:cors -- --fix --origin https://verifiedproperties.co.ke` on **both** buckets.
   The public bucket must end up allowing `cache-control` as a request header, or every photo,
   avatar and logo upload fails preflight with 403. Confirm `X-Content-Type-Options: nosniff`,
   the `image/webp` content type and the year-long `Cache-Control` survive.
5. **Resend sending domain.** Add a domain under `verifiedproperties.co.ke`, write its records into
   the zone, verify it, and only then rely on `EMAIL_FROM`. Confirm Better Auth cookies and trusted
   origins use the apex.
6. **Build and deploy the Worker.** `npx vinext check`, `npm run typecheck`, `npm run lint`,
   `npm test`, `npm run build`, `npm run build:vinext` — with the production public URL in the
   build. Then the Cloudflare dry run: **report the resource plan and wait for approval** before
   deploying, because the self-contained Response Store provisions cache resources and
   `cloudflare.config.ts` declares the apex, which is applied on deploy.
7. **Smoke-test on workers.dev.** `/`, `/properties`, `/pricing`, and `/api/health` returning
   **200 `{"status":"ok"}`** — that is the check that proves the new bundle is live, since the old
   one cannot return it. Then `/api/health/ops/<OPS_HEALTH_TOKEN>` returning 200.
8. **Bind the apex.** Worker custom domain for `verifiedproperties.co.ke`, which creates the
   proxied apex record. No Worker routes, no Vercel fallthrough, no `/account/*` carve-out.
9. **`www` and TLS.** Proxied DNS record for `www`, plus a zone Redirect Rule
   `www.verifiedproperties.co.ke/*` → `https://verifiedproperties.co.ke/$1`, 301. Set the zone's
   SSL mode to **Full (strict)**.
10. **Safaricom.** Update the registered C2B confirmation and validation URLs to the apex. Verify
    callback reachability and that `cf-connecting-ip` is what the guard reads. Keep STK callback
    confirmation and the STK Query API checks. **No real payment is run as a test.**
11. **Verify, then detach.** Work through the acceptance criteria. Then confirm the Vercel project
    has no custom domain (it has none today) and leave it deployed.
12. **Monitors.** Repoint UptimeRobot at the apex for both `/api/health` (5 min) and
    `/api/health/ops/<token>` (60 min, not 5 — a 5-minute ops poll alone keeps the Neon compute
    awake all month).

## Security requirements

- Credential values never reach `cloudflare.config.ts`, source control, a command-line argument, a
  log line, or this prompt. Secrets are written through the provider's own secret input.
- `.env.production.local` is **not** authoritative: its `DATABASE_URL` points at the dev branch and
  several entries are blank. Do not copy from it.
- Only `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_MAP_TOKEN` and `NEXT_PUBLIC_SENTRY_DSN` may reach the
  browser. `DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`, `PROD_DATABASE_URL_UNPOOLED`,
  `E2E_DATABASE_URL`, `NEON_API_KEY` and `E2E_NEON_*` are not Worker runtime settings and stay out.
- On Workers, trust **only** `cf-connecting-ip`; off Workers, never trust it. `src/lib/client-ip.ts`
  already decides this from `navigator.userAgent`. Do not add an environment variable to pick the
  header — unset on the Worker it would silently fall back to forgeable ones.
- Verification documents stay in the private bucket, reached only through short-lived `presignGet`.
- Do not widen `IMAGE_MIME_TYPES` or `DOCUMENT_MIME_TYPES`. Never accept SVG.
- Do not migrate, seed, reset or otherwise mutate the production database during hosting setup.
- No real payment during preview or cutover testing.

## Acceptance criteria

1. `https://verifiedproperties.co.ke` serves the site over TLS with Full (strict); `www` 301s to
   the apex.
2. `/api/health` returns **200 `{"status":"ok"}`** on the apex, and `/api/health/ops/<token>`
   returns 200 with every check passing.
3. A listing page renders photos from the storage host with `nosniff`, `image/webp` and the
   year-long `Cache-Control`.
4. Sign-up, email verification link, sign-in and password reset all work, with mail from a verified
   `verifiedproperties.co.ke` sender.
5. A photo, an avatar, an agency logo, an image verification document and a PDF all upload — tested
   once on the owner's phone, which has no Popover API support and is therefore the required old
   build.
6. Publishing is refused when the plan is inactive or the limit is reached, and the verified badge
   still derives from approved review + active verification subscription + active listing plan.
7. An STK push reaches checkout and a simulated callback is confirmed through the Query API;
   `payment_events` records it; a repeated callback changes nothing.
8. `npm run jobs:schedule -- --list` shows nine schedules on the apex with the widened crons and no
   `FAIL` on their last run.
9. Neon consumption after a full day is consistent with roughly 6 active hours a day, not 24.
10. The Vercel project is still deployed, has no custom domain, and its production environment is
    intact.

## Checks to run

From the project root, reporting exact output:

- `npx vinext check`
- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run test:integration` (needs `TEST_DATABASE_URL`; skip while Neon is over quota and say so)
- `npm run build`
- `npm run build:vinext`

Do not claim a check passed without running it.

## Manual test steps (after implementation)

1. `curl -s https://verifiedproperties.co.ke/api/health` → `{"status":"ok"}`, HTTP 200.
2. `curl -sI https://www.verifiedproperties.co.ke/pricing` → 301 to the apex.
3. `curl -s https://verifiedproperties.co.ke/api/health/ops/<OPS_HEALTH_TOKEN>` → 200, every check
   passing.
4. Open `/`, `/properties`, a listing detail page and `/pricing` on desktop and at 390px. Photos
   load; the mosaic gallery appears from `lg`.
5. Sign up with a throwaway address, follow the verification link from the email, sign in, sign out,
   reset the password.
6. As a lister: create a listing, upload three photos, an avatar and an agency logo **on the
   owner's phone**, submit a verification document (one image, one PDF), publish.
7. Check the contact rules: a verified lister's phone, WhatsApp and email show to a signed-out
   visitor; an unverified lister's show only when signed in.
8. Start an STK push in sandbox, confirm the browser poller settles it, and confirm
   `payment_events` has the callback and the query result.
9. `npm run jobs:schedule -- --list` → nine schedules, apex URLs, widened crons, no `FAIL`.
10. Watch Neon consumption for a full day and compare with the "Expected active hours" figures in
    `docs/OPERATIONS.md`.

Rollback if any of this fails badly: repoint the apex at Vercel, revert the provider callbacks and
the QStash base URL, and treat it as temporary.

## Amendments during implementation

**Step 2, 2026-12-23 — pushed with the Vercel base URL, not the apex.** As written, step 2 pointed
all nine schedules at `https://verifiedproperties.co.ke`. That was the wrong order: the apex holds
no DNS records until step 8, so every job would have failed name resolution, three retries at a
time, for every day in between — and the urgent half of this step is the intervals, not the URL. Run
instead as:

```
npm run jobs:schedule -- --base-url https://verifiedpropertieske.vercel.app
```

Verified in QStash afterwards: nine schedules, `notifications` `*/15` (was `*/5`),
`payment-checks` `*/30` (was `*/15`), retries 3, destinations unchanged, no stale schedule
deleted — **197 messages a day, down from 437**. Four still show `FAIL` on their last run, which is
the Neon quota and nothing else.

The destination change moves into step 6, which now runs `jobs:schedule` again with the apex and
changes nothing but the URLs.
