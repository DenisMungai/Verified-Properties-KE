# VerifiedPropertiesKE operations runbook

What is watched, what each alert means, and what to do. Written in S21 (`prompts/s21-monitoring-ops.md`).

Live site: **`https://verifiedproperties.co.ke`**, served by the Cloudflare Worker
`verified-properties-ke` since **2026-12-24** (see "Cutover, 2026-12-24" below). The Vercel project
`verified-properties-ke` (team `45-creatives`, region `fra1`) stays deployed and domain-free at
`https://verifiedpropertieske.vercel.app` as the emergency rollback target, and a push to `main`
still deploys to it. Since **2026-12-30** a push to `main` also builds and deploys the live Worker
through Workers Builds (see "Deploys: Workers Builds" below). Database: Neon project
`falling-sky-58396938`, branch `production` (`br-mute-star-b92vpkso`).

## Hosting: one Cloudflare origin

**Adapter: vinext, not OpenNext.** Two Cloudflare adapters were tried. `main` carried
`@opennextjs/cloudflare` 1.21.2 with `open-next.config.ts` and `wrangler.jsonc` (2026-12-20); the
vinext build that replaced it (2026-12-22) is the one actually deployed and smoke-tested, the one
`cloudflare.config.ts`, `npm run build:vinext` and `npx vinext check` describe, and the one this
runbook documents. The OpenNext files and dependencies were removed when the two lines were merged
on 2026-12-23. Do not add them back alongside vinext: two adapters building the same app from the
same `next.config.ts` will disagree about caching and routing.

Owner decision 2026-12-23: run production entirely on free tiers that permit commercial use, at
$0/month. Workers Paid ($5/mo) was offered and declined. The Cloudflare build is configured locally
and the Worker now serves the apex. Until 2026-12-24 production answered from Vercel, because the
Worker had no custom hostname and the zone (`6bbdbaee128c81b89448c7430e929ac9`) held 0 records of
any type. The owner approved the binding on 2026-12-24 and it was done that day.

### Deploys: Workers Builds (since 2026-12-30)

**A push to `main` deploys production.** The Workers Builds trigger on the Worker builds every
push to `main` of the `Verified-Properties-KE` repository (root `/`) and, if the build succeeds,
deploys it to `verifiedproperties.co.ke`:

- Build command: `npm run build:vinext`
- Deploy command: `npx vinext-cloudflare deploy --skip-build`
- Build variable: `NEXT_PUBLIC_SENTRY_DSN` (not secret). It is the only public setting inlined into
  client code (see "Required provider updates before cutover", step 2). Server-side settings such
  as `NEXT_PUBLIC_APP_URL` are read at runtime from the Worker's own variables, so the build does
  not need them.

**Why the docs used to say otherwise.** The trigger was created on 2026-12-20 for the OpenNext
setup and kept running `npm install && npm run cf:build` and `npm run cf:deploy` after those
scripts were removed on 2026-12-23. Every one of the 35 builds from 2026-12-22 to 2026-12-30
failed with `Missing script: "cf:build"`, so every deploy in that window was made by hand with
`npm run deploy:vinext`. The commands were corrected on 2026-12-30; the first build afterwards
succeeded and reported `No updated asset files to upload`, meaning it produced the same client
bundle as the manual deploy before it.

**Watching a deploy.** Workers & Pages → `verified-properties-ke` → **Deployments**, and the
**Builds** tab for the log. A version id and `Deploy complete` in the log are the proof the Worker
changed; `curl -sI https://verifiedproperties.co.ke | grep -i x-vinext-build-id` confirms it from
outside.

**When a build fails**, the live version is untouched. Fix and push again, or deploy by hand with
`npm run deploy:vinext`, which still works and needs `npx cf auth login` once on the machine.

**Holding a change back.** Pushing to `main` ships it, so the only way to keep a change off
production is to keep it off `main`: work on a branch and merge when it may go live.

**Adding a public setting.** If a new `NEXT_PUBLIC_*` value is ever inlined into client code, add
it as a build variable on the trigger as well as in `.env`. Otherwise automatic builds ship without
it, while manual deploys from a machine with `.env` look fine.

### Cutover, 2026-12-24

The apex was bound on the owner's explicit approval. What was done, in order, and what each step
produced:

1. **Worker settings.** `NEXT_PUBLIC_APP_URL` and `MPESA_CALLBACK_BASE_URL` were set to
   `https://verifiedproperties.co.ke` before the deploy, so Better Auth's `baseURL`, the links in
   generated mail and the then-current STK callback URL were right from the first request. 27
   secrets remain; the two were overwritten, not added. (`MPESA_CALLBACK_BASE_URL` was removed with
   Daraja on 2026-12-24 and deleted from the Worker on 2026-12-31.)
2. **Deploy.** `npx vinext-cloudflare deploy` uploaded version
   `4516b19f-7b35-4cda-b210-62b77481ddb9` (startup 6 ms, 4,786 KiB, 1,362 KiB gzipped, 47 assets
   uploaded and 63 already present) with the four expected bindings, and reported
   `verifiedproperties.co.ke (custom domain)` among its triggers. Because `cloudflare.config.ts`
   declares `domains`, this one command was both the deploy and the apex binding.
3. **Apex record.** The binding created a read-only proxied `AAAA` record for
   `verifiedproperties.co.ke` pointing at `100::`, tagged with `origin_worker_id`. It is managed by
   the Worker, so do not edit it by hand — detaching the custom domain is what removes it.
4. **`www`.** A zone ruleset `c5f4626276d74f53a879a44ca4ac8815` was created in the
   `http_request_dynamic_redirect` phase with one 301 rule on
   `(http.host eq "www.verifiedproperties.co.ke")` targeting
   `concat("https://verifiedproperties.co.ke", http.request.uri.path)` with
   `preserve_query_string`. The rule was created **before** the `www` DNS record, so there was no
   window in which `www` served the site unredirected. Then a proxied `AAAA` record for `www` at
   `100::`. Redirect rules run ahead of Workers, so `www` costs no Worker request.
5. **TLS.** The zone's SSL mode went from `full` to **`strict`**, with `certificate_status`
   `active` throughout.

Verified from outside straight afterwards: `/`, `/properties`, `/pricing`, `/sign-in` and
`/api/health` all 200 on the apex with a valid certificate (`ssl_verify_result=0`), the home page
carrying its real `<title>VerifiedPropertiesKE | Find. Buy. Rent. Invest.</title>`;
`https://www.verifiedproperties.co.ke/pricing?x=1` 301s to
`https://verifiedproperties.co.ke/pricing?x=1`, preserving path and query.

**What is knowingly still broken, and why that was accepted.** `/api/health/ops/<token>` on the
apex returns **503** with `database: fail` — the Neon allowance (section below), which resets
**2027-01-01**. Public pages render from the Response Store, but sign-in, sign-up, publishing and
payments fail, as they already did on Vercel. The owner chose to bind the domain on that
understanding rather than wait. From "Required provider updates before cutover", **nothing is
outstanding for payments**: the production bucket CORS rule (step 3) and the QStash destinations
(step 6) were **done 2026-12-24**, and step 5 (Safaricom's C2B URLs) was **removed** the same day
with Daraja; the Resend sending domain (step 7) was skipped by owner decision on 2026-12-24 and
**done 2026-12-31**, so mail goes out again — see that step. Until the QStash destinations move, the jobs run against Vercel,
which is harmless only because that deployment is still live.

### Next.js security upgrade, 2026-12-22

`next` and `eslint-config-next` moved **16.4.3 → 16.5.3** (minor, not a major), clearing seven
advisories that `next build` refused to build past. The ones that bear on this app:

- `GHSA-vvgp-ww4w-46vf` — cache poisoning of shared fallback shells in **Cache Components** via
  request-supplied placeholder route params. `cacheComponents` is on.
- `GHSA-rhh4-g77r-r9qj` — cross-user cache disclosure and poisoning in **`use cache`** with binary
  arguments. `src/lib/cache/public-listings.ts` uses `"use cache: remote"`.
- `GHSA-vc7v-qv4w-wrv8` — cache leak across root param values in nested `use cache`.
- `GHSA-7qx7-33qx-rqx2` — SVG rejection bypass in image optimization.
- `GHSA-pc58-hwjq-p385` — cross-client response injection in self-hosted apps forwarding responses.
- `GHSA-f3mh-rxg3-f5g2` (Edge runtime cookies) and `GHSA-mfr8-8qww-v76h` (`unstable_cache`) do not
  apply: no route sets `runtime`, and nothing calls `unstable_cache`.

`npx next upgrade --agent=security` could not run here — it downloads its own copy of Next and a
Windows Application Control policy blocks that copy's `@next/swc-win32-x64-msvc`, while the WASM
fallback spawns bare `npm`, which Git Bash cannot resolve. The upgrade was done with
`npm install next@16.5.3 eslint-config-next@16.5.3` instead, then pinned exactly to match the
project's convention. Checks after it: typecheck, lint, 621 tests, `next build`, `vinext check`
(96%, 0 issues) and `build:vinext` all pass.

One caveat left. Vercel production has run 16.5.3 since `e0e32dbb` deployed on 2026-12-23
(`dpl_5157GmhQCR7XKVqpVfdpvDL41EYf`, state READY), so those advisories are cleared there. But the
Cloudflare Worker's caching is vinext's own implementation, not Next's, so the Next patch does not
by itself prove the Worker is unaffected by the equivalent bugs. The bundle itself is no longer
behind, though: the Worker deployed on 2026-12-25 (version `714294d9-0d9c-4ca1-8ae8-8727c3835c45`)
was built from `main` at `342e3cc3`, which carries 16.5.3. Earlier notes below describing the
deployed Worker as older than this upgrade are superseded.

Clearing `.next/types` is needed whenever Next's version changes: the generated `validator.ts` and
`routes.d.ts` go out of step and `tsc` fails on them, which looks like a source error and is not.

### State as of 2026-12-22

Done on Cloudflare (account `02875fe2456c5aa439612f27d6fddfb5`, zone active on the Free plan):

- R2 enabled by the owner; bucket `verified-properties-ke-response-store-cache-bodies` created for
  the self-contained Response Store.
- Worker deployed from `cf deploy` (startup 5 ms). Bindings: `CACHE_METADATA` (Durable Object,
  created), `CACHE_BODIES` (R2), `ASSETS`, `CF_VERSION_METADATA`.
- 25 runtime settings written as encrypted Worker secrets.
- Smoke test on `https://verified-properties-ke.mungaidenis45.workers.dev`: `/`, `/properties` and
  `/pricing` all render 200. **`/api/health` returns 503 `{"status":"down"}`** — not the Neon
  blocker, as an earlier note here said, but a stale bundle: see the next paragraph.

**The deployed Worker is stale (verified 2026-12-23).** The live Worker is version `cd380a95`,
deployed 2026-12-22 08:35 UTC from `cf_cli`. That is an OpenNext-era build: it predates every
2026-12-23 commit — browser image encoding (`d1f30310`), the OpenNext removal (`c1b9dd88`) and the
CORS script (`e0e32dbb`). Its `/api/health` returns `{"status":"down"}`, a body that exists only in
the pre-2026-12-18 route which pinged the database; the current route
(`src/app/api/health/route.ts`, commit `ee8414ed`) returns `{"status":"ok"}` unconditionally and
opens no connection. So that 503 dates the bundle and says nothing about Neon. **Resolved
2026-12-24**: rebuilt with `npm run build:vinext` and redeployed as version
`4516b19f-7b35-4cda-b210-62b77481ddb9`, which answers `/api/health` with 200 `{"status":"ok"}` on
both the apex and the workers.dev host — a body the old bundle could not produce, so it is the
check that proves the replacement. **Superseded 2026-12-25**: the live Worker is now version
`714294d9-0d9c-4ca1-8ae8-8727c3835c45` (startup 7 ms, 4,750 KiB, 1,353 KiB gzipped, 6 new assets),
built from `342e3cc3` and smoke-tested on the apex: `/`, `/properties`, `/pricing`, `/sign-in`
and `/api/health` all 200 with `ssl_verify_result=0`, `/api/health` answering `{"status":"ok"}`,
`/api/health/ops/<wrong token>` a bare 404, and `www` still 301ing with path and query intact.

**Blocker — Neon compute quota.** Every connection string obtainable for project
`falling-sky-58396938` (pooled and direct, production branch `br-mute-star-b92vpkso` and dev
`br-ancient-pine-b91b3kvl`) returns `HTTP 402 "Your account or project has exceeded the quota"`.
Re-verified 2026-12-23 with a read-only `select` on `br-mute-star-b92vpkso`: still 402. Neon
reports `compute_last_active_at` **2026-12-21**, so the compute has served no query for two days,
and the consumption period ends **2027-01-01**.

An earlier note here read Vercel's `{"status":"ok"}` as proof that its `DATABASE_URL` still worked
and so could not be reproduced from the Neon API. That inference is void: `/api/health` has not
touched the database since `ee8414ed`, and public pages are served from `use cache: remote`, so a
200 there says nothing about the database. **Production's live data is down now, on Vercel too** —
sign-in, publishing, payments and every uncached query fail, while cached pages still render 200.
The cutover cannot complete until the allowance resets or the plan is upgraded.

**The allowance is per project, not per organisation.** An earlier note here implied an org-wide
quota because the org `org-red-poetry-09446460` runs five projects on one Free plan; that is wrong.
Neon's Free plan gives **100 CU-hours per project per month**, and a project whose compute runs out
is suspended for the rest of its billing period while the others carry on. Pausing or deleting
another project (Kijani House has its own overage) frees nothing here. Measured 2026-12-23 on
`falling-sky-58396938`: 396,619 compute-seconds = **110.2 CU-hours** against the 100 allowance, from
1,585,567 seconds (440 hours) of active time at 0.25 CU. The allowance resets **2027-01-01**.

**Databases since 2026-12-30** (`prompts/neon-dev-test-own-project.md`). Development work no
longer spends production's allowance:

| Project | Branch | Endpoint | Used by |
| --- | --- | --- | --- |
| `falling-sky-58396938` (Verified Properties KE) | `production` `br-mute-star-b92vpkso` | `ep-summer-morning-b9otl4v9` | The live Worker, and nothing else |
| `late-tree-05638973` (verifiedpropertieske-dev) | `dev` `br-steep-truth-bgwu4hnq` (default) | `ep-calm-night-bgoufntg` | `npm run dev`, `db:migrate`, `db:seed`; photo buckets `listing-photos` and `private-uploads` with CORS for localhost:3000 only |
| `late-tree-05638973` | `test` `br-restless-butterfly-bgvee0md`, a child of `dev` branched before the seed | `ep-cool-base-bgf645er` | `npm run test:integration` (needs empty tables) |
| `late-tree-05638973` | `e2e` `br-dry-dust-bgyuodw7`, a child of `dev` | `ep-soft-hat-bg5wmcm3` | `npm run e2e` |

Both projects are Frankfurt, Postgres 18, 0.25 CU, and each has its own 100 CU-hours. A new
migration is applied to `dev`, `test` and production. `test` must stay free of SAMPLE data:
don't run `db:seed` against it. `db:seed -- --remove` also deletes the photos in the dev bucket,
which `test` and `e2e` share with `dev`. The old `dev` (`br-ancient-pine-b91b3kvl`), `test`
(`br-little-grass-b9u1hdjk`) and `e2e` (`br-ancient-recipe-b99mstln`) branches in
`falling-sky-58396938` were deleted on 2026-12-30, with the old dev photo buckets;
`production` is now that project's only branch.

**Do not trust `.env.production.local` for production.** Its `DATABASE_URL` points at the **dev**
database (now `ep-calm-night-bgoufntg` in the dev project), and its Resend, Upstash, R2, Paystack
and Africa's Talking entries are blank. The authoritative production values are the Vercel
project's, and the ones that matter are stored there as *sensitive*, so they are write-only and
cannot be read back by API, CLI or dashboard.

### One origin: the browser encodes images (supersedes the 2026-12-22 hybrid split)

The 2026-12-22 decision kept upload handling on Vercel behind a `/account/*` prefix split, because
Workers Free allows 10 ms of CPU per request and the WASM photo and document codecs need far more.
That split is gone. The browser now produces every stored variant, so no request needs more than a
few milliseconds of CPU and one Cloudflare origin serves the whole site. With it goes the stale
window the split forced: a `revalidateTag` from an action now reaches the same Response Store that
serves the public page, so there is no 5-minute `PUBLIC_LIFE` gap to tolerate.

Where the work moved:

- `src/lib/storage/encode-image.ts` (client-safe) decodes with
  `createImageBitmap(file, { imageOrientation: "from-image" })`, resizes, and encodes the three
  photo widths, the two avatar squares, or a JPEG image document, through `OffscreenCanvas` where
  available. The canvas re-encode drops EXIF, GPS and camera data — the two properties
  `sharp().rotate()` gave us.
- The request step signs one PUT per variant **straight to the final public key**
  (`listings/<listingId>/<imageId>-960.webp` and so on), with the content type fixed server-side.
- `src/lib/storage/ingest.ts` finalizes: `head` each expected object for size and content type,
  `getRange` its first 32 bytes, and read the pixel size out of the WebP RIFF header
  (`webp-header.ts`). Nothing decodes. The minimum-size rules are re-checked from those parsed
  dimensions, so a client cannot publish a photo under 800×600 or an avatar under 200×200.
- Image verification documents are re-encoded to JPEG in the browser; the server keeps the
  signature check and PDFs keep their signature-and-`%%EOF` check and pass through untouched.
- `image-processing.ts` keeps the sharp path for `npm run db:seed`, the unit tests and a documented
  fallback. **Nothing a Server Action or route handler reaches may import it**, or sharp lands in
  the Worker bundle. The jSquash WASM codecs, their `*.worker.ts` modules and the Vite aliases are
  deleted.

**Old browsers fail loudly.** Some builds ignore `image/webp` in `toBlob` and return a PNG; the
encoder checks `Blob.type` and stops with an unsupported-browser message rather than uploading
something finalize would refuse. The owner's phone has no Popover API support, so it is an old build
and is the required test device for this path.

### Upload trust boundary (changed 2026-12-23)

Before this change the server guaranteed that every stored pixel had been produced by trusted code.
It no longer does. A signed-in user can store a file that is a valid WebP container with an
arbitrary payload behind it, and an image verification document is stored as the bytes that arrived.
This is accepted, deliberately, because:

- images are not executed, and are served from the storage host rather than the app origin, with a
  fixed `image/webp` content type, `X-Content-Type-Options: nosniff` and `IMMUTABLE_CACHE`;
- keys are server-generated and scoped per user (`isOwn*` in `src/lib/storage/keys.ts`), and
  finalize re-checks that a base key is one this server could have issued for that listing or owner;
- per-variant byte caps (2 MB for a photo variant, 512 KB for an avatar square) and the 8 MB upload
  cap still apply, and `sweepOrphans` deletes anything no row references after 24 hours;
- verification documents stay in the private bucket, reached only through short-lived `presignGet`
  URLs.

Do not widen `IMAGE_MIME_TYPES` or `DOCUMENT_MIME_TYPES`, and never accept SVG.

An object can now exist in the public bucket before finalize validates it. That is bounded: the key
carries a server-generated UUID, no row references it until finalize succeeds, and the orphan sweep
removes unreferenced public variants — including the one or two a half-finished multi-variant upload
leaves behind.

**A base key is not a secret.** Every published listing page carries its photos' base keys in their
image URLs, and an agency logo's owner segment (`agency-<agencyId>`) is shared by all of that
agency's admins. So finalize must never be the thing that deletes an object a row depends on:

- it refuses any base key a row already points at (`referencedBaseKeys`, `referencedAvatarKeys`,
  `referencedLogoKeys`), so a key can be finalized exactly once;
- a refused permission check deletes nothing and leaves the objects to the orphan sweep;
- the avatar path never deletes the key the row was just pointed at.

Together these mean every delete on a failure path is provably on a key no row references. An
earlier draft of this change deleted inside the refusal branch after only checking the key's shape,
which let any signed-in user wipe a published listing's photos by reading the key off its public
page. If that branch is ever reintroduced, this is the bug it brings back.

### Free-tier ceilings (figures of 2026-12-23)

| Service | Free allowance | Where we are |
| --- | --- | --- |
| Cloudflare Workers | 10 ms CPU per request, 100,000 requests/day | No request decodes an image; the whole site is one origin |
| Cloudflare zone, R2, Durable Object | Free plan, Response Store bucket | In use for the self-contained Response Store |
| Neon Postgres | **100 CU-hours per project per month** (400 active hours at 0.25 CU) | 110.2 used this period, over the allowance; the wake gate and the widened crons are what bring it back under |
| Upstash QStash | 500 messages/day | **197/day** since the schedules were re-pushed on 2026-12-23: 96 `notifications` (`*/15`), 48 `payment-checks` (`*/30`), 24 each for the two hourly jobs, 1 each for the five daily ones. It had been 437/day, because the widened intervals had never left `src/lib/jobs/schedules.ts` |
| Upstash Redis | Free database | Rate limits and the job wake gate |
| Vercel Hobby | personal or non-commercial use only | Rollback target only, no domain attached |

**Why the compute ran out.** A compute pinged every 5 minutes never reaches its idle suspend, so it
bills close to 744 hours a month (186 CU-hours at 0.25 CU) against the 400 hours the allowance buys.
`notifications` alone is 288 messages a day. Two things fix it together: the Redis wake gate
(`src/lib/jobs/wake.ts`), which lets a tick return without opening a connection when nothing is
queued, and the widened crons above. `suspend_timeout_seconds` is deliberately left alone.

**The crons are fixed; the wake gate is not (2026-12-23).** `npm run jobs:schedule` had never been
re-run, so QStash still held `notifications` at `*/5` and `payment-checks` at `*/15` — the pre-fix
intervals, which is what exhausted the allowance. They were **re-pushed on 2026-12-23**: QStash now
holds `*/15` and `*/30`, 197 messages a day, with the destinations deliberately left on the Vercel
URL until the cutover binds the apex (step 6 below).

The other half followed the same day: `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are
now Worker secrets, so the wake gate will not fall back to "always run" and spend the saving the
widened crons just bought. Both halves of the Neon fix are therefore in place before the
2027-01-01 reset, and the *Expected active hours* figures below now describe the live schedule.
What is left is to prove them: watch `get_project_consumption` over the first full month on
Cloudflare rather than trusting the estimate.

**Expected active hours** (schedule of 2026-12-25, floor pinned to :00 by prompt
`wake-gate-hour-slot`). What costs CU-hours is the number of separate wake windows: Neon keeps the
compute up for its 5-minute idle timeout after the last query, so each window is about 5.5 minutes
however small the work. Every hour has one window at :00, about 7–8 minutes long because
`plan-changes` runs at :02. `grace-expiry`, both gated jobs' hourly floor runs and the five daily
jobs all fall inside it: about **3 hours a day**. The UptimeRobot ops check (every 60 minutes, at a
minute UptimeRobot picks) is usually a window of its own: about **2.2 hours a day**. Background is
therefore **about 5.2 hours a day, ~160 active hours or ~40 CU-hours a month, against the 400 hours
(13 a day) the allowance buys**. Everything else comes out of the remainder: visitors on pages that
read the database, and real messages and payments (which wake the gated jobs at :30). Local
`npm run dev` and test runs no longer count here: since 2026-12-30 they use the separate dev
project `late-tree-05638973` (see "Databases" above). Aim to keep the total under about 10 hours a
day. The Free plan has no hourly or daily usage API
(`get_project_consumption` answers 403), so read the period totals instead: Neon console →
project → Usage, or `active_time_seconds` and `compute_time_seconds` from `describe_project`,
divided by the days elapsed. Don't shorten the idle timeout to cut usage: it only makes each wake
more expensive.

Neither widened interval delays a business rule past its stated window. A message alert is due 5
minutes (`ALERT_DELAY_MIN`) after the message and the gate is armed when it is sent, so the first
tick after that sends it. Payment confirmation does not wait for `payment-checks` at all: the
webhook route settles in its own `after()` and the browser's return page polls Verify for the
payer's own checkout, so this job is the backstop for a webhook that never arrived. Grace expiry, plan changes
and the verification lifecycle keep their own schedules.

**Vercel Hobby is not a steady state.** Hobby is for personal or non-commercial use, and a
paid-subscription marketplace is not that (Vercel [Terms](https://vercel.com/legal/terms),
[Fair Use](https://vercel.com/docs/limits/fair-use-guidelines)). The project stays deployed with no
custom domain purely as an emergency rollback; serving live paying traffic from it would put the
account back outside those terms.

### Runtime configuration

Use Cloudflare Worker variables for non-secret settings and Worker secrets for credentials. Never
put credential values in cloudflare.config.ts, source control, or command-line arguments.

Production variables/secrets used by the app:

- Build-time public settings: NEXT_PUBLIC_APP_URL (must be https://verifiedproperties.co.ke),
  NEXT_PUBLIC_MAP_TOKEN, and NEXT_PUBLIC_SENTRY_DSN.
- Database/auth: DATABASE_URL (Neon production pooled URL), BETTER_AUTH_SECRET. Optional
  GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (both Worker secrets) turn on Google sign-in; with
  either missing the button is hidden. See "Google sign-in" below.
- Object storage: STORAGE_S3_ENDPOINT, STORAGE_S3_REGION, STORAGE_ACCESS_KEY_ID,
  STORAGE_SECRET_ACCESS_KEY, STORAGE_PUBLIC_BUCKET, STORAGE_PRIVATE_BUCKET, and
  STORAGE_PUBLIC_BASE_URL.
- Email and rate limiting: RESEND_API_KEY, EMAIL_FROM, UPSTASH_REDIS_REST_URL, and
  UPSTASH_REDIS_REST_TOKEN.
- Jobs: QSTASH_URL, QSTASH_TOKEN, QSTASH_CURRENT_SIGNING_KEY, and QSTASH_NEXT_SIGNING_KEY.
- Payments: PAYSTACK_SECRET_KEY and PAYSTACK_WEBHOOK_ALLOWED_IPS. Optional SMS settings are
  AT_USERNAME, AT_API_KEY, and AT_SENDER_ID. Every MPESA_* variable was removed with Daraja on
  2026-12-24, and the eight still set on the Worker were deleted on 2026-12-31. Nothing reads them;
  delete any still set on another host (the spare Vercel project).
- Operations/build only: OPS_HEALTH_TOKEN and optional SENTRY_AUTH_TOKEN.

DATABASE_URL_UNPOOLED, TEST_DATABASE_URL, PROD_DATABASE_URL_UNPOOLED, E2E_DATABASE_URL,
NEON_API_KEY, and E2E_NEON_* are not Worker runtime settings. Keep migration, test, reset, and
operator credentials outside production Worker secrets. The complete development template is in
.env.example.

### Google sign-in

Set up in Google Cloud Console (prompt `google-sign-in`):

1. APIs & Services → **OAuth consent screen**: External, app name VerifiedPropertiesKE, authorised
   domain `verifiedproperties.co.ke`, scopes `openid`, `email`, `profile` only. These need no
   Google review; publish the app to **In production** once it works, or only listed test users
   can sign in.
2. **Credentials → OAuth client ID → Web application**. Authorised JavaScript origins:
   `https://verifiedproperties.co.ke` and `http://localhost:3000`. Authorised redirect URIs:
   `https://verifiedproperties.co.ke/api/auth/callback/google` and
   `http://localhost:3000/api/auth/callback/google`.
3. `npx wrangler secret put GOOGLE_CLIENT_ID --name verified-properties-ke` and the same for
   `GOOGLE_CLIENT_SECRET` (there is no wrangler.toml, so `--name` is required),
   then `npm run deploy:vinext`. Locally, put both in `.env.local`.

How it behaves: Google only links to an existing email/password account whose email is verified.
Otherwise the person is sent back to `/sign-in` with "An account with this email already exists"
and keeps using their password. That stops someone pre-registering another person's address.
Mail was off until 2026-12-31, so most password accounts made before then are unverified: expect
that message for them. Password sign-ups since then get a verification email. New Google
users get `buyer_tenant`, a verified email and no profile photo.

### Client IP behind Cloudflare

`src/lib/client-ip.ts` is the single place that decides which header carries the client address,
and both `requestIp` (`src/lib/payments/cidr.ts`) and `clientIp` (`src/lib/request.ts`) go
through it. Each host strips only its own header:

- On Workers, trust **only** `cf-connecting-ip`. Cloudflare *appends* the real address to whatever
  `x-forwarded-for` the caller sent and passes `x-real-ip` through untouched, so on Workers both are
  caller-controlled. When `cf-connecting-ip` is missing the helper returns null and the callback
  fails closed, rather than reading a header the caller may have written.
- Off Workers, trust `x-real-ip` then the first `x-forwarded-for` entry, and **never**
  `cf-connecting-ip`. This matters because the Vercel deployment stays publicly reachable at its
  `*.vercel.app` host as the rollback path and Vercel does not strip `cf-connecting-ip`: a webhook
  sent straight there carrying `cf-connecting-ip: 52.31.139.75` would otherwise satisfy the
  Paystack allowlist.

The runtime is read from `navigator.userAgent`, which the Workers runtime sets and no request can
change. That is deliberately preferred to an environment variable, because a variable left unset on
the Worker would silently fall back to the forgeable headers.

### Required provider updates before cutover

Every step here changes a provider and needs the owner's explicit approval for that step. Nothing
below is done as part of ordinary implementation work.

1. Verify the Cloudflare Worker production settings and add all required variables/secrets from the
   list above. **27 are set as of 2026-12-23**, after `UPSTASH_REDIS_REST_URL` and
   `UPSTASH_REDIS_REST_TOKEN` were written that day (the account's one Redis database,
   `verifiedpropertieske-prod`, `amused-hare-152343.upstash.io`, which answers `PONG` and already
   holds the wake-gate floor keys `vpk:wake:ran:notifications` and `vpk:wake:ran:payment-checks`).
   The Upstash pair is not optional in production — `getRateLimiter` throws
   `RateLimitUnavailableError` without it, so sign-in and every rate-limited action fail closed, and
   the job wake gate silently falls back to "always run", which is half of what exhausted the Neon
   allowance. `RESEND_API_KEY` and `EMAIL_FROM` followed on 2026-12-31, with step 7's sending
   domain. Note that this one Redis database serves dev and production alike; the local
   `.env` simply leaves the pair blank.
2. **Done 2026-12-24.** Set NEXT_PUBLIC_APP_URL and MPESA_CALLBACK_BASE_URL to
   `https://verifiedproperties.co.ke`. Neither needs a rebuild: both are read server-side through `getServerEnv()`, and no client
   component references them (verified 2026-12-24). `NEXT_PUBLIC_SENTRY_DSN` is the one public
   setting that *is* inlined into client code, so changing that one does mean another build.
3. Add the apex origin to the CORS rules of **both** object-storage buckets, with
   `npm run storage:cors`. The public bucket receives browser PUTs of the finished photo and avatar
   variants, the private bucket receives verification documents; allowed methods `PUT`, `GET`,
   `HEAD`, allowed headers `content-type` on both and **`cache-control` on the public one**. Keep
   verification documents private.

   ```
   npm run storage:cors -- --list                                          # what is set now
   npm run storage:cors -- --fix                                           # add missing headers
   npm run storage:cors -- --fix --origin https://verifiedproperties.co.ke  # and the apex
   ```

   It reads `STORAGE_*` from the environment and never prints a credential, so to act on production
   export that branch's values for the one command rather than writing them to a file here. It
   prints the endpoint, which names the branch — check it before `--fix`. Changes are additive:
   existing origins, methods and max-age are kept.

   The `cache-control` header is not optional: a public variant's PUT is signed with
   `IMMUTABLE_CACHE`, and the browser must send it or the signature will not match. If uploads
   start failing with a 403 from the storage host, this rule is the first thing to check.

   **Done 2026-12-24 on both branches.** Dev (`br-ancient-pine-b91b3kvl`) was done 2026-12-23;
   production (`br-mute-star-b92vpkso`) followed, with `--fix --origin https://verifiedproperties.co.ke`.
   Both buckets now read `AllowedOrigins: [vercel app, localhost:3000, 127.0.0.1:3000, apex]`,
   `AllowedMethods: ["PUT","GET","HEAD"]`, `MaxAgeSeconds: 3600`, with `AllowedHeaders`
   `["content-type","cache-control"]` on `listing-photos` and `["content-type"]` on
   `private-uploads`. Proved with a live preflight, not just the rule dump: `OPTIONS` on each
   bucket with `Origin: https://verifiedproperties.co.ke` and `Access-Control-Request-Method: PUT`
   returns **200** and echoes the apex plus exactly those headers, while an anonymous `GET` on
   `private-uploads` still returns **403**.

   Neon's API has no CORS endpoint, so this needs that branch's storage credential. Issuing a fresh
   one from the Neon API is not required and was not done: the production pair is already on disk in
   `.env` as `PROD_STORAGE_ACCESS_KEY_ID` / `PROD_STORAGE_SECRET_ACCESS_KEY` (prefixed so it cannot
   shadow the dev `STORAGE_*` the app and tests use). Map them onto `STORAGE_*` for the one command:

   ```
   STORAGE_S3_ENDPOINT=https://br-mute-star-b92vpkso.storage.c-7.eu-central-1.aws.neon.tech \
   STORAGE_S3_REGION=eu-central-1 STORAGE_PUBLIC_BUCKET=listing-photos \
   STORAGE_PRIVATE_BUCKET=private-uploads \
   STORAGE_ACCESS_KEY_ID=$PROD_STORAGE_ACCESS_KEY_ID \
   STORAGE_SECRET_ACCESS_KEY=$PROD_STORAGE_SECRET_ACCESS_KEY \
   node --import tsx scripts/storage-cors.ts --list
   ```

   `npm run storage:cors` also works — a variable set on the command line wins over the script's
   `--env-file` flags (verified 2026-12-24) — but any `STORAGE_*` you leave out silently falls back
   to the dev values in `.env.local`, so a partial set reads the prod endpoint with the dev key and
   fails `AccessDenied`. Calling the script directly, as above, keeps all five explicit. The
   credential in use is `verifiedpropertieske-prod`.
4. Confirm the public bucket serves `X-Content-Type-Options: nosniff` and that objects keep the
   `image/webp` content type and the year-long `Cache-Control` the presign fixed.
5. ~~Update Safaricom's registered C2B confirmation/validation URLs.~~ **Removed 2026-12-24**:
   Daraja is gone (`prompts/remove-daraja-paystack-only.md`), so there is nothing to register with
   Safaricom and no M-Pesa callback of our own to reach. M-Pesa is still offered, through Paystack's
   `mobile_money` channel, and Paystack's webhook is protected by its signature and published IPs.
   What remains for payments at cutover is only that `PAYSTACK_SECRET_KEY` is the live key and
   `PAYSTACK_WEBHOOK_ALLOWED_IPS` is either unset (so the published IPs apply) or correct.
6. Re-point all nine QStash schedules with
   `npm run jobs:schedule -- --base-url https://verifiedproperties.co.ke`. **The intervals are
   already done** — re-pushed on 2026-12-23 against the Vercel base URL, because pointing a
   schedule at an apex with no DNS records would only have failed, with retries, for every day
   until step 8. This run therefore changes the destinations alone.

   **Done 2026-12-24.** All nine now read `https://verifiedproperties.co.ke/api/jobs/<job>`, none
   paused, confirmed by reading them back with `--list`. Checked first, before moving them: an
   unsigned `POST` to the apex returns **401 `invalid_signature`**, not **503
   `jobs_not_configured`**, so the Worker carries the QStash signing keys and really verifies —
   `handle-request.ts` distinguishes the two, which is what makes that probe worth anything.

   Delivery to the apex is proven for the two schedules that have since fired: at 07:30 UTC
   `vpk-notifications` and `vpk-payment-checks` were both `DELIVERED` **200 on the first attempt**,
   against Vercel's pattern of a 500 then a retry. Read these with
   `GET https://qstash.upstash.io/v2/events?count=40` using `QSTASH_TOKEN`; `--list` shows
   destinations, never run outcomes.

   **That 200 is narrower than it looks.** `GATED_JOBS` in `src/lib/jobs/wake.ts` is exactly
   `["notifications", "payment-checks"]`, so those two answered from the Redis wake gate with
   `status: "skipped"` and never opened Postgres. They prove the route, the signature and Redis
   from the Worker — not the database. The other seven open Postgres and will keep returning 500
   while Neon is over quota, exactly as they did on Vercel (`vpk-grace-expiry` 07:05 and
   `vpk-plan-changes` 07:10 on 2026-12-24, each 500 then retried). So "all nine read `SUCCESS`"
   waits on the allowance reset (2027-01-01) or a plan upgrade; moving the destinations neither
   caused nor can fix it. First non-gated runs on the apex: `vpk-grace-expiry` at 08:05 UTC and
   `vpk-plan-changes` at 08:10 UTC — a 500 there is the Neon blocker, while any *other* error would
   mean a Worker env problem instead.
7. Verify the sending domain in Resend before relying on `EMAIL_FROM`, and confirm Better Auth
   cookies and trusted origins use the apex.

   **Done 2026-12-31.** `verifiedproperties.co.ke` was added to Resend (the apex, region
   `eu-west-1`, open and click tracking off, sending only) and verified the same day. Its four
   records are in the Cloudflare zone, all DNS-only and commented "Resend sending domain":

   | Type | Name | Value |
   |---|---|---|
   | TXT | `resend._domainkey` | the DKIM key Resend issued |
   | MX | `send` | `feedback-smtp.eu-west-1.amazonses.com`, priority 10 |
   | TXT | `send` | `v=spf1 include:amazonses.com ~all` |
   | CNAME | `rsend` | `send.forge.rmta.net` |

   None of them is on the apex, so Cloudflare Email Routing for `support@verifiedproperties.co.ke`
   (the apex MX `route1/2/3.mx.cloudflare.net` and the apex SPF `include:_spf.mx.cloudflare.net`) is
   untouched. Do not add a second SPF record on the apex: a name may hold only one.

   The Worker has `RESEND_API_KEY` (a sending-only key limited to this domain) and `EMAIL_FROM` =
   `VerifiedPropertiesKE <no-reply@verifiedproperties.co.ke>`, set with
   `npx wrangler secret put … --name verified-properties-ke` (two "Secret Change" deployments at
   12:10 UTC). `createTransport` (`src/lib/email/send.ts`) needs both, and in production refuses
   rather than falling back to the console. A test email from that sender reached the owner's inbox
   at 12:12 UTC, which proves the domain sends. It does not prove the Worker's key: the site could
   not complete a password reset while Neon was over quota, so the first end-to-end proof is step
   5a of `GO_LIVE_RUN_SHEET.md`.

   The Resend account is on the **free plan**: 100 emails a day and 3,000 a month, shared with the
   owner's other projects, and this was its third and last free domain. If daily volume nears 100,
   upgrade (Pro removes the daily cap) rather than adding a second account.

   Bounces and spam complaints come back through a Resend webhook into `email_events` and alert
   through the `email_delivery` ops check: see "Email delivery" in section 2.

   **History.** The step was skipped by owner decision on 2026-12-24 and stayed off for a week.
   While it was off, password reset and email change were silently never delivered (`createAuth`
   sends them fire-and-forget, deliberately, so response timing cannot reveal whether an account
   exists), and no reminder went out. Nothing burned its retries: Neon was over quota for the whole
   week, and since 2026-12-25 (`prompts/reminder-email-attempt-guard.md`) an attempt is spent only
   when a message reached Resend. With no `RESEND_API_KEY` / `EMAIL_FROM` the sending jobs claim
   nothing; if Resend refuses the sender or the credential mid-run (`validation_error`,
   `invalid_from_address`, the api-key and quota codes), the claim is released — the reminder row
   is deleted, a notification delivery is rolled back one attempt — and the rest of that run is
   skipped, and the `notifications` job holds its wake gate for `EMAIL_UNAVAILABLE_WAKE_MIN`
   (60 minutes). So every still-due reminder goes out on the next run. A reminder whose due window
   (5 days, then 1 day before the period end) passed while mail was off is never sent: it is not
   queued for later.

   That guard is still in place. `emailUnavailable` in a job summary now means the key or the
   sender has stopped working (a rotated or revoked key, the domain unverified, the quota spent):
   check Resend's dashboard and the Worker's secrets.

   The Better Auth half of this step still stands: `baseURL` and `trustedOrigins` come from
   `NEXT_PUBLIC_APP_URL`, which moved to the apex in step 2.

### Build, verify, cut over, and roll back

1. Run npx vinext check, npm run typecheck, npm run lint, npm test, npm run build, and
   npm run build:vinext.
2. Merge to `main` **before** cutover, so the Vercel rollback target is not older than the Worker.
3. Configure non-production values and run npm run dev:vinext; verify public pages, auth/session
   behavior, uploads (photo, avatar, agency logo, image document, PDF), cache invalidation,
   /api/health, and safe callback/job simulations. Test one upload on an old browser build.
4. Set production Worker values/secrets, build with the production public URL, and perform the
   Cloudflare dry run. **Report the resource plan and wait for approval**: the self-contained
   Response Store provisions cache resources, and `cloudflare.config.ts` now declares
   `domains: ["verifiedproperties.co.ke"]`, which is applied on deploy.
5. **Done 2026-12-24.** On approval, deploy and smoke-test. Note that the deploy *is* the binding:
   `cloudflare.config.ts` declares `domains`, so there is no deploy-then-bind sequence. There are
   **no Worker routes**, no Vercel fallthrough and no `/account/*` carve-out.
6. **Done 2026-12-24.** Redirect `www` to the apex with a zone Redirect Rule
   (`www.verifiedproperties.co.ke/*` → `https://verifiedproperties.co.ke/$1`, 301) plus a proxied
   DNS record for `www`. A rule costs no Worker request and needs no second custom domain. Create
   the rule before the DNS record, not after.
7. **Done 2026-12-24.** Set the zone's SSL mode to **Full (strict)**; it was `full`.
8. Verify TLS, apex/www behaviour, callbacks, email links, images, login, listing and billing flows.
   Then remove any custom domain from the Vercel project and leave it deployed, domain-free.
9. **Roll back** by pointing the apex back at Vercel — attach the domain to the Vercel project and
   revert provider callbacks and QStash schedules to the Vercel URL. Treat this as an emergency
   path, not a resting state: Hobby does not permit serving this site's paying traffic, so fix
   forward and return to Cloudflare. Keep the Vercel project and its production environment intact
   until Cloudflare has been stable.

**A deploy that ends in `fetch failed` is usually half-done, and retrying finishes it.** On
2026-12-25 `npm run deploy:vinext` uploaded the 6 new assets, listed the four bindings, then
printed `{"error":{"kind":"command","message":"fetch failed"}}` and `cf deploy failed with exit
code 1` — the asset upload had succeeded and the Worker script upload had not. Nothing was live
from that attempt and nothing was broken by it: asset filenames are content-hashed, so the orphaned
uploads were invisible to the running bundle. Re-running the same command straight away reported
`No updated asset files to upload` and completed in about 26 seconds. So on `fetch failed`, check
whether a version id and `Deployed ... triggers` were printed; if they were not, just run the
command again rather than rebuilding. Only treat it as a real failure if the retry fails too, and
confirm either way by curling the apex — a version id in the output is the only proof the Worker
changed.

Do not run a real payment during preview testing. Do not migrate, seed, reset, or otherwise mutate
the production database during hosting setup.

---

## 1. Monitors and alerts

| What | Tool | Checks | Alerts to |
| --- | --- | --- | --- |
| Site up | UptimeRobot, every 5 min | `GET /api/health` → `200 {"status":"ok"}` when the site answers. It never queries the database (see the note below) | the owner's email, set in UptimeRobot |
| Database, jobs and payment callbacks | UptimeRobot, every 60 min | `GET /api/health/ops/<OPS_HEALTH_TOKEN>` → `200` when every check passes, `503` naming the failing checks | the owner's email, set in UptimeRobot |
| Server and browser errors | Sentry (free plan) | New issues from `onRequestError`, the browser SDK and `global-error.tsx` | the owner's email, Sentry's "notify on new issues" rule |

The alert address lives only in UptimeRobot and Sentry settings, never in the repo.

**Monitors and Neon's compute.** Neon scales the compute to zero only after 5 minutes with no
queries, and the Free plan allows 100 CU-hours a month per project (about 400 hours at 0.25 CU).
Anything that queries Postgres every 5 minutes keeps it awake all month and uses the allowance up.
So `/api/health` doesn't touch the database, and the polling jobs go through the Redis wake gate
(`src/lib/jobs/wake.ts`). The ops monitor does read the database (that's how it checks jobs and
webhooks); at a 5-minute interval it alone keeps the compute awake, so run it every 60 minutes
unless you're on a paid Neon plan. "Free-tier ceilings" above has the current figures and the
expected active hours a month.

**The ops checks** (`src/lib/monitoring/rules.ts`):

| Check | Fails when |
| --- | --- |
| `database` | The reads fail or take longer than 8 s. Every other check then reads `ok`, because it is unknown. |
| `jobs_overdue` | A job that has run before has no finished (`ok` or `skipped`) run in twice its interval. The body lists `overdueJobs`. |
| `jobs_failing` | A job's latest run has status `failed`. The body lists `failingJobs`. |
| `payment_webhooks` | Paystack confirmed money we got no webhook for, or a webhook was refused. The body adds `webhooks` with the three counts. See "Payment webhooks" below. |
| `email_delivery` | In the last 3 hours Resend reported at least 1 spam complaint, or 3 or more permanent bounces, for our sender. The body adds `email` with `complaints` and `hardBounces`. It clears by itself once the window passes. See "Email delivery" below. |

Job intervals for this check are `JOB_INTERVAL_MS` (`src/lib/jobs/schedules.ts`), which is **not**
the cron for the two gated jobs: `notifications` and `payment-checks` fire every 15 and 30 minutes
but write no run when the wake gate declines the tick, so they count as hourly (`WAKE_FLOOR_MIN`).
With `grace-expiry` and `plan-changes` also hourly, every job but the five daily ones is overdue
after 2 hours without a finished run; a daily job after 48.

**Pause alerts** (planned maintenance, a known outage you are already handling): UptimeRobot →
the monitor → **Pause**; resume afterwards. In Sentry, **Ignore** or **Mute** the issue
(for a time, or until it happens N more times). Don't delete monitors to silence them.

---

## 2. Alert runbooks

Start every incident by writing down the time the alert arrived. Fill in an incident note
(section 6) once it's over.

### Site down (`/api/health` is Down)

1. Open the site. If Vercel shows its own error page, check [vercel-status.com](https://www.vercel-status.com)
   and Vercel → Project → Deployments: is the latest deployment **Ready**?
2. A deploy just went out → **roll back** (section 3) first, then investigate.
3. `/api/health` doesn't query the database, so a database outage shows on the ops monitor
   (`database: fail`), not here. For that: Neon console → project → `production` branch →
   **Monitoring**. Is the compute active? Check [neonstatus.com](https://neonstatus.com). A
   suspended compute wakes on the next query; a Neon incident means waiting.
4. Vercel → Project → Logs, filter `/api/health`, for the error *name* (bodies never carry it).
5. If `DATABASE_URL` was rotated or changed, confirm the Vercel value matches the Neon
   connection string for `production` (pooled), then redeploy from Git (not "Redeploy", which
   keeps the old env values).

### `jobs_overdue`

Jobs are run by Upstash QStash schedules calling `POST /api/jobs/<job>`.

1. Admin → **Jobs & emails** (`/admin/jobs`): which job, when it last finished.
2. Upstash console → QStash → **Schedules**: the `vpk-<job>` schedule exists and is not paused.
   **Logs / DLQ**: are deliveries failing (401/403 = signing keys; 5xx = the route; timeouts)?
3. Signing keys rotated? `QSTASH_CURRENT_SIGNING_KEY` / `QSTASH_NEXT_SIGNING_KEY` on the host must
   match the console. Redeploy after changing them.
4. Schedules missing (new QStash account or region):
   `npm run jobs:schedule -- --base-url https://verifiedproperties.co.ke` with `QSTASH_TOKEN` in
   `.env.local`. Use the host the site is actually served from.
5. QStash free plan: **197 deliveries a day against 500** since the intervals were widened
   (2026-12-23). If the quota ran out, deliveries stop until the next day; reduce frequency rather
   than upgrading — the two polling jobs are gated, so a longer cron costs almost nothing.
6. Overdue but nothing wrong? `notifications` and `payment-checks` write no `job_runs` row on a tick
   the wake gate declined, so "last finished" can legitimately be up to `WAKE_FLOOR_MIN` (60 min)
   old, and the alert fires at twice that.
7. To catch up by hand: `npm run jobs:run -- <job>` runs it against the database in `.env`
   (local dev, **not** production). For production, trigger the schedule from the QStash console.

### `jobs_failing`

1. Admin → **Jobs & emails** → **Failed runs (last 7 days)**: the job, time and summary.
2. Vercel → Logs, filter `[jobs] <job>`: the failing step and error name.
3. Sentry: a matching issue usually has the stack trace.
4. Fix forward or roll back (section 3). The next scheduled run clears the alert once it
   finishes `ok`.
5. `payment-checks` or `grace-expiry` failing affects billing: check flagged payments and lapsed
   subscriptions the same day.

### Payment webhooks (`payment_webhooks` fails)

**What the check measures.** Card payments that Paystack's Verify **confirmed as successful** in a
window from 2 hours to 15 minutes ago, and how many of those have no `card_webhook` event. Money
moved, so Paystack had something to tell us; if it never arrived, the webhook path is broken. It
fails when **two or more** confirmations are in the window and **at least half of them, and at least
two**, are missing a webhook — or when **a single webhook was refused** (see below). It replaced the
Daraja `payment_callbacks` check on 2026-12-25 (`prompts/paystack-webhook-stall-check.md`).

**What it cannot be.** An abandoned checkout never confirms, so a payer who closes Paystack's page
cannot trip this — that is exactly what the old check got wrong by counting STK *pushes*. One
confirmation on its own never trips it either: no traffic is not an outage. So a failure is real.

**The monitor is hourly**, to keep Neon's compute asleep, so the alert can be up to an hour behind
the fault; the 105-minute judging window is wide enough that at least one poll always sees it.

The body carries the counts when it fails, and the server log has the same line:

```json
{ "status": "fail", "checks": { "payment_webhooks": "fail", "...": "ok" },
  "webhooks": { "confirmed": 2, "missing": 2, "rejected": 0 } }
```

1. **`rejected` above zero is a configuration fault, not an outage.** The IP allowlist is applied
   *after* the signature passes, so those were bodies Paystack genuinely signed and we refused.
   Compare the allowlist in force with Paystack's published webhook IPs — that is
   `PAYSTACK_WEBHOOK_ALLOWED_IPS` when it is set, otherwise the built-in `PAYSTACK_WEBHOOK_IPS`
   that a live key falls back to (`src/lib/card/config.ts`). The `payment_events` rows of type
   `callback_rejected` carry the refused IP and reason (admin → Billing → payments).
2. **`missing` with `rejected` zero:** Paystack either sent nothing or we rejected the signature
   (which records nothing and answers 401). Open the Paystack dashboard → the transaction → its
   webhook delivery attempts and response codes. A 401 from us means the secret key and the
   webhook no longer match — see `PAYSTACK_SECRET_KEY` in "Rotate a secret"; a delivery that was
   never attempted is Paystack's side, and the webhook URL in their dashboard is the next thing to
   check.
3. **Nothing is lost while webhooks are down:** `payment-checks` re-runs Paystack's Verify for
   pending payments, the browser's return page polls it, and the nightly `reconciliation` job
   follows up. Confirmation is late, not missed — which is why this is urgent but not an emergency.
4. Check `payment-checks` is running — it is what settles payments while webhooks are failing.
5. The check clears itself once the confirmations that tripped it age past 2 hours, so confirm the
   fix with a real payment rather than by waiting for green.

**At go-live**, clear the sandbox billing rows before the first real payment, so this check and
`reconciliation` only ever judge real transactions. The KES 1 test of 2027-01-01 runs before that
clear-out, checked by its own reference: see [`GO_LIVE_RUN_SHEET.md`](GO_LIVE_RUN_SHEET.md). The
clear-out itself is `npm run billing:clear-sandbox`, run as
[`prompts/go-live-clear-sandbox-billing.md`](../prompts/go-live-clear-sandbox-billing.md) sets out.

**The Paystack account is shared with FitConnect** (`prompts/card-webhook-foreign-events.md`,
2026-12-30). Paystack sends every event to every enabled webhook destination, so each app receives
the other's events. Ours acknowledges any signed event whose `data.reference` is not one of ours
(`VPKC-<uuid>`) with 200 and stores nothing, because it carries FitConnect's customers. The Worker
log shows `[card] webhook ignored: not our reference event=<name>`. Such events still pass the
signature and IP checks first, so a refused one still counts as `rejected`.

The destinations are:

- **The dashboard's single Live Webhook URL** is FitConnect's,
  `https://fitconnect.co.ke/api/webhooks/paystack`. Never `www.`: it redirects, and a redirected
  webhook is lost. Don't put a second URL in that field.
- **Ours is an API-managed endpoint.** Create it with the live secret key:
  `POST https://api.paystack.co/integration/webhooks/endpoints`, body
  `{"name":"VerifiedPropertiesKE","url":"https://verifiedproperties.co.ke/api/payments/card/webhook","events":["charge.success"]}`.
  List endpoints with `GET /integration/webhooks/endpoints`, test one with
  `POST /integration/webhooks/endpoints/<code>/ping`, and turn one off with `PATCH …/<code>`
  `{"enabled": false}`. Ours is **`WHK_eb4fc969`** ("Verified Properties", `charge.success`,
  enabled; it already existed when checked on 2026-12-30, so don't create a second). A ping on
  2026-12-30 reached the Worker, passed the signature and IP checks, and was logged as
  `webhook ignored: not our reference event=unrecognised` (a ping carries no reference).

### Email delivery (`email_delivery` fails)

**What feeds it.** Resend's webhook (`POST /api/email/webhook`, prompt
`resend-bounce-complaint-webhooks`) sends us `email.bounced` and `email.complained`. The route
checks the signature with `RESEND_WEBHOOK_SECRET`, ignores events from the account's other
projects' domains (the webhook is account-wide), and appends one row per delivery to
`email_events`: event type, bounce type, the Resend email id, a masked recipient (`w•••@…`) and
the subject. No full address and no user id, so the table holds nothing to erase for a deletion
request. Resend already stops sending to a bounced or complained address on its own; this check is
only the alert.

**Thresholds** (`EMAIL_EVENT_WINDOW_MS`, `EMAIL_MAX_COMPLAINTS`, `EMAIL_MAX_HARD_BOUNCES` in
`src/lib/monitoring/rules.ts`): any complaint, or a third permanent bounce, within 3 hours.
Transient bounces are recorded and never count. The 3-hour window keeps one event red for at least
two hourly runs, so UptimeRobot alerts, and then lets the monitor recover instead of masking other
failures for a day.

1. Resend → **Emails**, filter by status *Bounced* or *Complained*, or search `email_events` by
   time (read-only): the `resend_email_id` finds the message and its full detail in Resend.
2. **A complaint:** which email was it (the subject says: reminder, digest, receipt)? A complaint
   about a transactional email usually means the person doesn't recognise the sender, or the
   message reads like marketing. Look at that template before sending more of the same kind.
3. **Several hard bounces:** likely typos at sign-up, or a burst of fake sign-ups. Check
   `/admin` for a spike of new accounts; Resend has already suppressed the addresses.
4. Resend → **Settings → Usage**: if the bounce rate nears 4% or the complaint rate 0.08%, Resend
   may pause sending for the whole account, and that would stop the other projects' mail too.
5. A rejected webhook (bad signature) shows in the Worker log as
   `[email] webhook refused: bad signature` and in Resend → **Webhooks** → the endpoint as
   non-2xx attempts. Usually a rotated secret: see section 5.

### New Sentry issue

1. Open the issue: route, release, how many users, first and last seen.
2. Messages are scrubbed: emails show as `j•••@example.com`, phones as `+254 7•• ••• 678`, long
   tokens as `•••`. Request bodies, cookies, headers, query strings and users are never sent.
3. One-off from a bot or old browser → **Ignore**. Regression from the latest deploy → roll back
   (section 3). Otherwise open a fix.
4. Resolve the issue when the fix is deployed; Sentry reopens it if it comes back.

### Flagged payments

Not an UptimeRobot alert: check admin → **Billing** → **Flagged payments** after any payment
alert, and weekly.

1. A flagged payment was paid but **not** activated (amount mismatch, unknown invoice, duplicate).
2. Compare the gateway reference and amount with the invoice (the Paystack dashboard; for a row
   predating 2026-12-24, the M-Pesa receipt against the M-Pesa statement).
3. Resolve it in admin billing; every action is written to `billing_audit_log`. Which action to
   choose, the Paystack refund and dispute steps, and the replies to listers are in
   [`BILLING_PROCESS.md`](BILLING_PROCESS.md).

---

## 3. Roll back a bad deploy

**On Cloudflare (after cutover):** Workers & Pages → the Worker → **Deployments** → the previous
version → roll back to it. The apex switches with it; the custom domain stays bound to the Worker.

**On Vercel (until cutover, and for the emergency path):** Vercel → Project → **Deployments** → the
previous deployment marked **Ready** → **⋯** → **Promote to Production**. The live site switches in
seconds. The next push to `main` deploys normally again, so fix forward before pushing.

**Through Git:** `git revert <bad commit>` on `main` and push. Workers Builds redeploys the Worker
(and Vercel redeploys its copy). If the build fails, deploy by hand with `npm run deploy:vinext`.

**Database migrations don't roll back with the code.** Every migration so far is additive, so the
previous deployment runs against the newer schema. If a future migration is destructive, write its
rollback note in the slice prompt before applying it.

---

## 4. Restore from backup

Two kinds of backup exist:

- **History (point in time):** any moment in the last **6 hours** (project history retention,
  21,600 s on the free plan; Neon console → project → **Settings**).
- **Snapshots:** the free plan keeps **one** manual snapshot. Today that is
  `production-manual-2026-11-10` (taken 2026-11-10 18:33 UTC). Replace it after big changes:
  delete the old one, then take a new one.

**Rehearsal record** (2026-11-11, S21):

| Item | Value |
| --- | --- |
| Restore window | 6 hours of history, plus the one manual snapshot |
| Source | Snapshot `production-manual-2026-11-10` (production as of 2026-11-10 18:33 UTC). A point-in-time snapshot couldn't be taken because the free plan's one snapshot slot was in use |
| Time from request to queryable branch | **13 seconds** (requested 07:48:39 UTC, first query answered 07:48:52) |
| Row counts compared | `users` 1, `properties` 1, `property_images` 13, `subscriptions` 1, `invoices` 2, `payments` 2, `verification_requests` 0, `messages` 0, `data_requests` 0: identical. `payment_events` 18 vs 19 and `job_runs` 902 vs 1145: exactly the 1 `reconciliation` event and 243 job runs recorded after the snapshot |
| Problem found | The restore was **finalized** (the tool's default for a new branch). Neon swapped the restored copy in as `production` for about 3 minutes. See the incident note `docs/incidents/2026-11-11-restore-rehearsal-swap.md`. Put back by hand; no data lost except one job-run log row |
| Rehearsal branch deleted | Yes, after production was put back |

### Rehearse (production is never written)

**Always restore unfinalized.** A finalized restore moves production's compute onto the restored
copy and renames the branches, so the live site runs on the backup. In the Neon console, choose
"restore to a new branch" and do **not** tick finalize / "replace"; with the CLI or API, pass
`finalize: false`.

1. Neon console → **Branches** → **Create branch**. Parent `production`, **Point in time** one
   hour ago (or restore the snapshot to a new branch, unfinalized), name `restore-rehearsal-<date>`,
   with its own compute. Note the time you click Create and the time the branch's SQL Editor first
   answers `select 1`.
2. Check **production is still default** and still has endpoint `ep-summer-morning-b9otl4v9`
   (Branches list). If not, stop and follow the incident note's fix.
3. In the SQL Editor, run the same row counts and latest timestamps on the rehearsal branch and on
   `production`. Every difference must be explained by activity since the restore point.
4. Delete the rehearsal branch. Record the results in the table above.

### Restore for real

1. **Stop writes:** pause the QStash schedules (Upstash → QStash → Schedules) so jobs don't write
   while you restore. Optionally promote a maintenance deploy.
2. **Choose the point in time** just before the damage (Neon → `production` → **Monitoring** /
   your incident timeline).
3. **Preferred: restore `production` in place.** Neon → Branches → `production` → **Restore** →
   point in time. Neon keeps the pre-restore state as a backup branch. The connection string and
   endpoint stay the same, so Vercel needs no change.
   - **Photos stay on the old branch.** Storage buckets belong to the branch *id*
     (`br-mute-star-b92vpkso`), and Vercel's `STORAGE_*` values name that id. The rehearsal's
     restored branch had no buckets. After a finalized restore the old branch is renamed (e.g.
     `production (old)`) but still holds every photo: **don't delete it**. Photos keep loading
     because Vercel still points at it.
4. **Alternative: restore to a new branch** and point the app at it: create a branch from the point
   in time, then in Vercel set `DATABASE_URL` (pooled), and the `STORAGE_*` endpoint if photos
   should come from that branch, to the new branch's values. Redeploy **from Git** (Vercel's
   "Redeploy" keeps the old env values).
5. Resume the QStash schedules. Payments made between the restore point and now exist at
   **Paystack** but not in the database: run `reconciliation`, then compare the Paystack
   dashboard's transactions for the gap against the `payments` rows and record what is missing in
   admin billing. For a row predating 2026-12-24 the receipt is on the M-Pesa statement instead.
6. Write the incident note.

**Protected branches** would block accidental deletes and resets, but the free plan allows none
(checked 2026-11-11: "maximum number of protected branches for your current plan"). Turn it on
for `production` if the plan is upgraded. Until then, never run delete or reset on
`br-mute-star-b92vpkso`: it is production, and it holds the photo storage buckets.

---

## 5. Rotate a secret

General rule: change the value in Vercel → Project → Environment Variables (Production) and in your
local `.env.local` if you use it there, then **deploy from Git** (push a commit, or Deployments →
Create from `main`). "Redeploy" of an old deployment keeps its old values.

| Secret | Steps |
| --- | --- |
| `OPS_HEALTH_TOKEN` | Generate a new value (24+ random characters, e.g. `openssl rand -hex 24`). Set it in Vercel, deploy, then edit the UptimeRobot ops monitor URL to the new token. Between the deploy and the URL edit the monitor shows Down; pause it for those minutes. |
| `PAYSTACK_SECRET_KEY` | Paystack dashboard → **Settings → API Keys & Webhooks → Generate new secret key**. Set it on the host and deploy, then revoke the old key. The key signs nothing of ours: it authenticates Initialize and Verify calls, and Paystack signs its webhooks with the key in force when it sends them, so rotate and deploy together. A checkout opened with the old key still verifies, because Verify is looked up by reference. |
| Database password | Neon → project → **Roles** → `neondb_owner` → **Reset password**. Update `DATABASE_URL` (pooled) in Vercel and your local `PROD_DATABASE_URL_UNPOOLED`, deploy. The site is down between the reset and the deploy: do it at a quiet time. |
| Sentry DSN | Sentry → Project settings → **Client Keys** → create a new key, set `NEXT_PUBLIC_SENTRY_DSN` in Vercel, deploy, then disable the old key. (A DSN can only send events; rotate it if it's being abused for spam.) |
| Upstash Redis | Upstash → the database → **Reset password/token**. Update `UPSTASH_REDIS_REST_TOKEN` in Vercel, deploy. Until the deploy, the old token is refused and the app's rate limits fail open (logged as `[rate-limit] provider error`; Better Auth's own limiter still applies), so deploy straight away. If the variable is *removed*, production refuses rate-limited actions instead. |
| QStash | Upstash → QStash → **Roll signing keys**: set the new `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY` in Vercel, deploy. Rotating `QSTASH_TOKEN` only affects `npm run jobs:schedule`. |
| `BETTER_AUTH_SECRET` | New value, deploy. Signs everyone out; email links in flight stop working. It also encrypts stored Google tokens; we never use them, and each Google sign-in replaces them, so nothing else breaks. |
| `RESEND_WEBHOOK_SECRET` | Resend → **Webhooks** → the `/api/email/webhook` endpoint → **Rotate signing secret**. Set it with `npx wrangler secret put RESEND_WEBHOOK_SECRET --name verified-properties-ke` straight away: until then every delivery is refused with 401, and Resend retries them for a while, so nothing is lost if you're quick. |
| `GOOGLE_CLIENT_SECRET` | Google Cloud Console → APIs & Services → Credentials → the VerifiedPropertiesKE OAuth client → **Add secret**. Set it with `npx wrangler secret put GOOGLE_CLIENT_SECRET --name verified-properties-ke`, deploy, check a Google sign-in, then disable the old secret in the console. A sign-in started before the deploy fails once and works on retry. |

Never paste a secret into a chat, issue or commit. `.env` and `.env.local` are gitignored.

---

## 6. Incident note template

Keep notes in `docs/incidents/YYYY-MM-DD-short-name.md`.

```markdown
# <short name>

- **What:** what users saw
- **When:** alert time, start, end (Africa/Nairobi)
- **Impact:** who and how many; payments or listings affected
- **Cause:** what actually broke
- **Fix:** what was done, and by whom
- **Follow-ups:** changes to make this less likely or quicker to fix, with owners
```

---

## 7. Not monitored yet

- **Email sending stopping.** Bounces and complaints alert through the `email_delivery` ops check
  (section 2), but nothing alerts when our own sends stop, for example a revoked
  `RESEND_API_KEY`. The `emailUnavailable` count in the `renewal-reminders`,
  `verification-lifecycle`, `notifications` and `review-reminders` summaries is the only signal,
  and it has to be read in the logs; the guard of 2026-12-25 keeps those sends from spending their
  attempts, which makes a breakage recoverable, not visible.
- **Payment webhooks.** Monitored since 2026-12-25: the `payment_webhooks` ops check catches both
  a stalled webhook path and a refused webhook (sections 1 and 2). What is still unmonitored is
  Paystack's own settlement and payout failures, which show only in their dashboard.
- **Performance.** Sentry tracing is off. Use Vercel Analytics / Speed Insights if needed.
- **Paging.** Alerts are email only.

## 8. Running the end-to-end suite

Added in S22 (`prompts/s22-e2e-a11y-perf.md`). The suite runs locally only, never in CI and never
against production. Results and findings are in `docs/QUALITY_REPORT.md`.

**Where it runs.** On the Neon `e2e` branch of the dev project (`late-tree-05638973`, branch
`br-dry-dust-bgyuodw7`, endpoint `ep-soft-hat-bg5wmcm3`; moved from the production project on
2026-12-30), a child of `dev`. The suite starts its own `next dev` on
`http://localhost:3100`. It builds into `.next-e2e/`, so your own `npm run dev` on :3000 can keep
running. That server uses the e2e branch, **no Paystack key** — hosted checkout is off, so
checkout says "Payments are not set up yet" and shows no Pay button. The journey opens the invoice
with `e2e/support/open-invoice.ts` (the button's own `resolvePurchase` + `preparePlanInvoice`,
e2e database only) and settles it the way an off-platform payment is settled: a billing admin
records it — local-disk storage, in-memory rate
limits and emails printed to `server.log` in the suite's temp folder
(`%TEMP%\verifiedpropertieske-e2e`, kept outside the project so the dev server doesn't reload on
every log line). Every helper that writes to a database refuses
any endpoint except the e2e one.

**Once.** Put these in `.env.local`:

- `E2E_DATABASE_URL` and `E2E_DATABASE_URL_UNPOOLED`: the e2e branch's pooled and direct strings.
- `NEON_API_KEY` (Neon console > Account > API keys), `E2E_NEON_PROJECT_ID=late-tree-05638973`
  and `E2E_NEON_BRANCH_ID=br-dry-dust-bgyuodw7`. Never point these at `falling-sky-58396938`: the
  reset is a branch restore, and a restore on the production project once swapped production. These let each run reset the branch from
  `dev` first.

**Each run.**

```bash
npm run e2e                          # reset the branch, start :3100, run every spec (about 25 min)
npm run e2e -- e2e/journey.spec.ts   # one file (the admin setup still runs first)
npm run e2e:report                   # open the HTML report; failed tests keep a trace
                                     # (traces live in %TEMP%\verifiedpropertieske-e2e\test-results)
```

- Without `NEON_API_KEY`, reset the branch yourself (Neon console > Branches > e2e > Reset from
  parent) and run with `E2E_SKIP_RESET=yes`.
- `E2E_REUSE_SERVER=yes` reuses a server you started with `node --import tsx e2e/server.ts`.
- Each run creates `e2e-*-<run id>@example.test` accounts and one listing on the e2e branch only.
- Each run starts from a clean `.next-e2e` folder, so the first pages compile slowly.
- Don't run `npm run build` while the suite runs. It rewrites `tsconfig.json` and
  `next-env.d.ts`, which the e2e dev server watches.
- If a run hangs in setup and the server log shows "Compiled in …" after every request, that is
  the dev-server reload loop (`docs/QUALITY_REPORT.md`, "Suite stability"). Stop the run, delete
  `.next-e2e` and run again.

**Performance and query plans** (read-only):

```bash
node --import tsx e2e/perf/web-vitals.ts https://verifiedpropertieske.vercel.app <listing-slug>
node --conditions=react-server --import tsx e2e/perf/explain.ts   # e2e branch only
```

After an e2e run, `next-env.d.ts` points at `.next-e2e` types until your next `npm run dev`. The
file is gitignored and harmless.
