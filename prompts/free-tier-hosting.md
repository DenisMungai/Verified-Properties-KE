# Free-tier hosting: browser-side image encoding, compute budget, Cloudflare-only cutover

## Goal

Run VerifiedPropertiesKE in production on `verifiedproperties.co.ke` entirely on free tiers that
permit commercial use, at $0/month recurring.

Three parts, in this order:

- **A — Uploads.** Move photo, avatar/logo and image-document re-encoding out of the server and
  into the browser, so no request needs more than Cloudflare Workers Free's 10 ms CPU budget. This
  is what makes a single Cloudflare origin possible.
- **B — Compute budget.** Bring the Neon project back under its 100 CU-hour monthly allowance by
  letting its compute sleep, and bring QStash under its 500 messages/day allowance.
- **C — Cutover.** Serve the whole site from the Worker on the apex domain, delete the Vercel
  prefix split that part A makes unnecessary, and take the domain off Vercel Hobby.

Owner decision 2026-12-23: stay on every free tier. Workers Paid ($5/mo) was offered and declined.

## References read

- `AGENTS.md` — prompt workflow, Next.js 16 project rules, §6 business rules, §8 security, §9 checks.
- `docs/OPERATIONS.md` — the Cloudflare migration state, the hybrid-split decision of 2026-12-22,
  the runtime configuration list, client-IP handling, and the cutover/rollback steps this prompt
  replaces.
- `prompts/cloudflare-workers-migration.md` — the migration decisions this prompt supersedes where
  they assume server-side WASM codecs and a Vercel fallthrough.
- `prompts/s4-images.md`, `prompts/s12-verification.md`, `prompts/lister-avatars.md`,
  `prompts/s9-jobs.md`, `prompts/jobs-redis-wake-gate.md` — the upload, document, avatar and job
  decisions being changed.
- Vercel [Terms of Service](https://vercel.com/legal/terms) and
  [Fair Use Guidelines](https://vercel.com/docs/limits/fair-use-guidelines) — Hobby is for personal
  or non-commercial use; a paid-subscription marketplace is not that.
- Neon [Free plan limits](https://neon.com/faqs/free-plan-limits-and-quotas) and
  [plans](https://neon.com/docs/introduction/plans) — **100 CU-hours per project per month**,
  per project and not shared across the organisation; a project's compute is suspended for the rest
  of the billing period when it runs out.

## Existing code and live state inspected

Verified on 2026-12-23, not taken from the runbook:

- Worker `verified-properties-ke` is deployed (version of 2026-12-22, `cf_cli`) with bindings
  `ASSETS`, `CACHE_BODIES` (R2), `CACHE_METADATA` (Durable Object), `CF_VERSION_METADATA` and 25
  secrets. `/`, `/properties` and `/pricing` return 200 on the workers.dev host; `/api/health`
  returns 503.
- Zone `verifiedproperties.co.ke` is active on the Free plan with **0 DNS records, 0 Worker routes
  and 0 Worker custom domains**. SSL mode is `full`.
- Worker secrets present: the 25 listed in `docs/OPERATIONS.md`. **Absent**:
  `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `RESEND_API_KEY`, `EMAIL_FROM`.
- Neon project `falling-sky-58396938`: 396,619 compute-seconds = **110.2 CU-hours** this period
  against a 100 CU-hour allowance, from 1,585,567 seconds (440 hours) of active time at 0.25 CU.
  Every connection returns HTTP 402. Allowance resets 2027-01-01.
- QStash: 9 schedules, all pointing at `verifiedpropertieske.vercel.app`, totalling ≈436
  messages/day against the free 500/day. `vpk-notifications` at `*/5` alone is 288 of them. Six of
  the nine report `FAIL` on their last run.
- Vercel team `45-creatives` is on the **`hobby`** plan; the project has only
  `verifiedpropertieske.vercel.app` attached, no custom domain.
- `src/lib/storage/ingest.ts` — `ingestUpload` / `ingestAvatarUpload`: read the browser's upload
  from the private bucket, call `processImage` / `processAvatar`, write variants to the public
  bucket, always delete the temporary upload.
- `src/lib/storage/image-processing.ts` (sharp) and `image-processing.worker.ts` (jSquash WASM,
  swapped in by the `vite.config.ts` alias), plus `src/lib/verification/documents.ts` and
  `documents.worker.ts`. The WASM copies exist only for the Workers runtime and are what exceed the
  10 ms CPU budget.
- `src/lib/storage/keys.ts` — every key is server-generated; `isOwnUploadKey`,
  `isOwnAvatarUploadKey`, `isOwnVerificationUploadKey` scope uploads to one user.
- `src/lib/storage/limits.ts` — `VARIANT_WIDTHS` `[480, 960, 1600]`, `AVATAR_SIZES` `[128, 384]`,
  `MAX_UPLOAD_BYTES` 8 MB, `MIN_PHOTO_WIDTH/HEIGHT` 800×600, `MIN_AVATAR_SIDE` 200,
  `MAX_INPUT_PIXELS` 40 MP, `MAX_WORKER_INPUT_PIXELS` 8 MP, `PRESIGN_SECONDS` 300.
- `src/lib/storage/object-store.ts` — `presignPut` fixes key, content type and length;
  `presignGet`, `get(key, maxBytes)`, `put`, `delete`, `list`. Implementations: `s3.ts`,
  `dev-disk.ts`, and the in-memory test store.
- `src/lib/storage/cleanup.ts` — the orphan sweep already deletes public listing and avatar
  variants older than 24 hours with no DB row, and unreferenced verification documents.
- Call sites, all three with the same request → `putFile` → finalize shape:
  `src/app/account/listings/photo-actions.ts` with `src/components/listings/PhotoManager.tsx`;
  `src/lib/storage/avatar-upload.ts` with `src/components/account/AvatarUploader.tsx` (avatars and
  agency logos); `src/lib/verification/lister.ts` with
  `src/components/verification/DocumentChecklist.tsx`.
- `src/lib/verification/rules.ts` — `DOCUMENT_MIME_TYPES` is `application/pdf`, `image/jpeg`,
  `image/png`. `cleanDocument` passes PDFs through after a signature and `%%EOF` check and
  re-encodes image documents.
- `src/lib/rate-limit.ts` — `getRateLimiter` throws `RateLimitUnavailableError` in production when
  Upstash is unset, so the missing secrets are a hard failure, not a degradation.

## Decisions and assumptions

1. **The browser produces the final variants; the server never decodes.** Cloudflare counts CPU
   time only, not time waiting on I/O, so reading an object back is affordable and decoding is not.
2. **Presign straight to the final public keys.** The browser PUTs each finished variant to its
   final key in the public bucket (`listings/<listingId>/<imageId>-480.webp` and so on) rather than
   to a temporary private object the server then copies. Accepted consequence: an object can exist
   in the public bucket before finalize validates it. It is bounded because the key carries a
   server-generated UUID and is unguessable, no DB row references it until finalize succeeds, and
   `sweepOrphans` already deletes unreferenced public variants after 24 hours.
3. **Keys stay server-generated.** The client never supplies a key, a path segment or a content
   type. The request step returns one presigned URL per variant for keys the server chose, with the
   content type fixed to `image/webp` server-side.
4. **Validation moves from "re-encode it" to "inspect the container".** Finalize checks each stored
   object's size and content type with a `head`, reads only its first bytes with a `getRange`, and
   parses width and height out of the WebP RIFF header (`VP8 `, `VP8L`, `VP8X`). No decode. The
   minimum-dimension rules are re-checked server-side from those parsed dimensions, so a client
   cannot publish a photo below 800×600 or an avatar below 200×200.
5. **This is a deliberate reduction in guarantee, and it is recorded as one.** Today the server
   guarantees every stored pixel was produced by trusted code. After this change a signed-in user
   can store a file that is a valid WebP container with arbitrary payload behind it. Accepted
   because images are not executed, they are served from the storage host rather than the app
   origin, with a fixed `Content-Type` and `X-Content-Type-Options: nosniff`, under per-user key
   scoping and the existing size caps. Do not widen the accepted types to SVG.
6. **Orientation and metadata.** `createImageBitmap(file, { imageOrientation: "from-image" })`
   applies EXIF orientation, and a canvas re-encode drops EXIF, GPS and camera data — the same two
   properties `sharp().rotate()` gave us. Encode with `OffscreenCanvas.convertToBlob` where
   available, falling back to `<canvas>.toBlob`.
7. **Old browsers must fail loudly, not silently.** Some browsers ignore `image/webp` in `toBlob`
   and hand back a PNG. Check the returned `Blob.type` and, when it is not `image/webp`, stop with a
   clear message rather than uploading something the server will reject. The owner's phone has no
   Popover API support, so it is an old build and is the required test device for this path.
8. **Image documents re-encode to JPEG, not WebP**, so `DOCUMENT_MIME_TYPES` does not change and
   the admin viewer keeps working. PDFs keep today's signature-and-`%%EOF` check and pass through
   untouched; that path is already cheap enough for Workers Free.
9. **Input cap in the browser.** Keep `MAX_INPUT_PIXELS` (40 MP) as the browser-side guard and
   remove `MAX_WORKER_INPUT_PIXELS` / `MAX_WORKER_MEGAPIXELS`, which only ever existed for the
   Worker isolate's memory budget.
10. **Keep sharp, delete the WASM copies.** `image-processing.ts` and `documents.ts` stay for
    `npm run db:seed`, the unit tests and a documented fallback. Delete
    `image-processing.worker.ts`, `documents.worker.ts`, `image-data-polyfill.ts`, their
    `vite.config.ts` aliases and the `@jsquash/*` dependencies.
11. **Compute budget is a scheduling problem.** A compute that is pinged every 5 minutes never
    reaches its idle suspend, so it bills close to 744 hours a month (186 CU-hours at 0.25 CU). The
    allowance is 400 hours of 0.25 CU. Widen the polling intervals and let the Redis wake gate skip
    the database when nothing is queued. Do not change `suspend_timeout_seconds`.
12. **Pausing other Neon projects does not help.** The allowance is per project. Kijani House has
    its own bucket and its own overage; it is not competing with this project. Correct the earlier
    note in `docs/OPERATIONS.md` that implies an org-wide quota.
13. **Vercel stops being part of the live path.** The split disappears, the domain never points at
    Vercel, and the project stays deployed only as an emergency rollback. Record that using it for
    live paying traffic would put the account back outside Hobby's terms, so it is an
    emergency-only path and not a steady state.
14. **No new paid service, and no change to business rules.** Entitlement, the derived verified
    badge, ranking, contact visibility and moderation are untouched.

## Files likely to change

- `src/lib/storage/limits.ts` — drop the worker pixel constants, add variant encode quality and a
  per-variant maximum byte size.
- **New** `src/lib/storage/encode-image.ts` — browser-side decode, resize, square-crop and WebP
  encode for photos and avatars; client-safe, no server imports.
- **New** `src/lib/storage/webp-header.ts` — WebP container dimension parsing, server and test only.
- `src/lib/storage/object-store.ts`, `s3.ts`, `dev-disk.ts` and the in-memory test store — add
  `head(key)` and `getRange(key, length)`.
- `src/lib/storage/ingest.ts` — replace `ingestUpload` / `ingestAvatarUpload` with finalize
  functions that validate already-stored variants instead of processing an upload.
- `src/lib/storage/avatar-upload.ts`, `src/app/account/listings/photo-actions.ts`,
  `src/app/account/agency/logo-actions.ts` — request step returns one presigned URL per variant;
  finalize validates and writes the row.
- `src/components/listings/PhotoManager.tsx`, `src/components/account/AvatarUploader.tsx`,
  `src/components/verification/DocumentChecklist.tsx` — encode before requesting, upload each
  variant, report one progress figure across them.
- `src/lib/verification/lister.ts`, `src/lib/verification/documents.ts` — image documents arrive
  pre-encoded; keep the PDF path.
- **Delete** `src/lib/storage/image-processing.worker.ts`,
  `src/lib/verification/documents.worker.ts`, `src/lib/storage/image-data-polyfill.ts`.
- `vite.config.ts` — remove both aliases. `package.json` / `package-lock.json` — remove `@jsquash/*`.
- `cloudflare.config.ts` — no routes; the apex binds as a custom domain.
- `scripts/jobs-schedule.ts` or its schedule table — widen `vpk-notifications` and
  `vpk-payment-checks`.
- `docs/OPERATIONS.md` — replace the hybrid-split section, correct the Neon quota note, record the
  new upload trust boundary, the free-tier ceilings and the new cutover and rollback steps.
- `.env.example` and `README.md` where the hosting description changes.
- Tests: `image-processing.test.ts`, `ingest.test.ts`, `cleanup.test.ts`, the photo/avatar/document
  action tests, plus new tests for `webp-header.ts`.

## Implementation requirements

### Part A — uploads

1. Encode in the browser to exactly the sizes the server expects: `VARIANT_WIDTHS` for photos (fit
   inside, never enlarged) and `AVATAR_SIZES` for avatars and logos (centre-cropped squares).
2. Request step: re-check session, the manage rule, listing status, photo count and the existing
   rate-limit policies **before** signing anything, exactly as `requestPhotoUploadAction` does now.
   Sign one PUT per variant, content type fixed server-side, content length fixed to the encoded
   byte length the client reports, `PRESIGN_SECONDS` unchanged.
3. Finalize step: for every expected variant key, `head` it, reject a missing object, a wrong
   content type or one past the per-variant byte cap, then `getRange` its first bytes and parse its
   dimensions. Re-check `MIN_PHOTO_WIDTH`/`MIN_PHOTO_HEIGHT` or `MIN_AVATAR_SIDE` against the
   largest variant, and that no variant is wider than its target. On any failure delete every
   variant of that base key and return the user-facing message, writing no row.
4. Keep the three-step shape and every existing user-facing message in `REJECT_MESSAGES` and
   `FAILURE_MESSAGES` that still applies; add new wording only where a new failure exists.
5. Partial upload failure must leave nothing behind: if any variant PUT fails, the client reports
   it and finalize is not called; the orphan sweep removes whatever landed.
6. Image documents: encode to JPEG in the browser, upload to the private bucket under the existing
   verification upload key, and keep the server's signature check. PDFs are unchanged.
7. Remove the Worker WASM path and its dependencies once the browser path passes, not before.

### Part B — compute and message budget

8. Widen `vpk-notifications` to `*/15` and `vpk-payment-checks` to `*/30`, and make each polling
   job return without touching the database when the Redis wake gate says there is nothing queued.
   Keep every job idempotent and keep QStash signature verification.
9. State the resulting figures in `docs/OPERATIONS.md`: messages per day against the free 500, and
   expected active hours per month against the 400 that 100 CU-hours buys at 0.25 CU.
10. Do not reduce correctness to save compute: payment confirmation, grace expiry and verification
    lifecycle must still run on time. If a longer interval would delay a business rule past its
    stated window, keep the interval and say so.

### Part C — cutover

11. Set the four missing Worker secrets and confirm `NEXT_PUBLIC_APP_URL` and
    `MPESA_CALLBACK_BASE_URL` are the apex. Rebuild after any `NEXT_PUBLIC_*` change.
12. Bind `verifiedproperties.co.ke` as the Worker's custom domain and make `www` redirect to the
    apex. No Worker routes, no Vercel fallthrough, no `/account/*` carve-out. Set zone SSL to Full
    (strict).
13. Update Safaricom's C2B confirmation/validation URLs, the storage CORS origins and
    `STORAGE_PUBLIC_BASE_URL`, Better Auth origins, and re-point all nine QStash schedules with
    `npm run jobs:schedule -- --base-url https://verifiedproperties.co.ke`.
14. Verify the sending domain in Resend before relying on `EMAIL_FROM`.
15. Merge to `main` before cutover so the Vercel rollback target is not older than the Worker.
16. Do not deploy, bind the domain or change a provider setting until the owner approves that step
    explicitly. Report the resource plan from the dry run first.

## Security requirements

- Keep `DATABASE_URL`, `BETTER_AUTH_SECRET`, storage credentials, Daraja keys, QStash signing keys,
  Resend and Upstash out of client code, tracked files, logs and command arguments. Never print a
  secret value.
- Every action keeps its session check, permission check, Zod validation and rate limit. The
  request step must refuse before signing, never after.
- Keys stay server-generated; reject any client-supplied key that fails the `isOwn*` checks.
- Public variants are served with a fixed `image/webp` content type, `X-Content-Type-Options:
  nosniff` and `IMMUTABLE_CACHE`. Verification documents stay private and are reached only through
  short-lived `presignGet` URLs.
- Do not widen `IMAGE_MIME_TYPES` or `DOCUMENT_MIME_TYPES`, and never accept SVG.
- Keep `src/lib/client-ip.ts` trusting only `cf-connecting-ip` on Workers, and keep the M-Pesa
  callback failing closed when it is absent.
- Keep the callback token, the Safaricom IP allowlist and STK Query confirmation exactly as they
  are. No real payment during testing.
- Do not seed, migrate or reset the production database during this work.

## Acceptance criteria

- A listing photo, an avatar, an agency logo, an image document and a PDF document can all be
  uploaded on the Worker, and nothing in the request path decodes an image.
- Finalize rejects, with nothing written and nothing left in storage: a missing variant, a wrong
  content type, an oversized object, a non-WebP body, a photo under 800×600 and an avatar under
  200×200.
- `sweepOrphans` still removes unreferenced public variants and unfinalised uploads, including ones
  left by a failed multi-variant upload.
- No `@jsquash` dependency, no `*.worker.ts` codec module and no Vite alias remain.
- `docs/OPERATIONS.md` records the new trust boundary, the corrected per-project Neon quota, the
  free-tier ceilings with current figures, and cutover and rollback steps with no Vercel
  fallthrough.
- The site answers on `https://verifiedproperties.co.ke` with `/api/health` returning `ok`, `www`
  redirecting to the apex, and the Vercel project holding no custom domain.
- No secret value appears in any tracked file, log or command output.

## Checks to run

- `npx vinext check`
- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`
- `npm run build:vinext`
- `npm run e2e` for the upload flows where the harness covers them

Report the exact output. Do not claim a check passed without running it.

## Exact manual test steps expected after implementation

1. `npm run dev:vinext`, sign in as a test lister, and upload a large JPEG (≥ 12 MP) to a draft
   listing. Confirm three WebP variants appear, the card and detail page render them, and the
   stored dimensions match the largest variant.
2. Repeat on the owner's own phone — the one without Popover API support — and confirm either a
   successful WebP upload or the explicit unsupported-browser message, never a silent failure or a
   PNG upload.
3. Upload a PNG avatar and an agency logo; confirm both square variants and the fallback initials
   behaviour are unchanged.
4. Upload one PDF and one JPEG verification document; confirm the PDF is byte-identical, the image
   is re-encoded, both stay private, and an admin can open each through its presigned URL.
5. Negative cases, by driving the finalize action directly: a key whose object was never PUT, an
   object with `Content-Type: text/html`, a 300×200 photo, a 100×100 avatar. Each must return a
   user-facing message and leave no row and no object.
6. Confirm a second user cannot finalize a key issued to the first.
7. Run the orphan sweep against a half-finished upload and confirm every stray variant is removed.
8. Edit a published test listing's photos and confirm the public page updates — with one origin
   there is no stale window to tolerate.
9. Send a signed QStash test request to each widened job and confirm it returns without waking the
   database when the gate is closed, and does its work when it is open.
10. With production secrets set, run the Cloudflare dry run, review its resource plan, then on
    explicit approval deploy, bind the apex, check `/api/health`, sign in, view a listing, open the
    billing pages, and send a mocked M-Pesa callback. Keep the Vercel project deployed, with no
    domain attached, as the emergency rollback.
