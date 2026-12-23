# VerifiedPropertiesKE

Kenyan property marketplace. Listers pay a monthly M-Pesa subscription to publish listings, and
a separate monthly fee for a "Profile verified" badge that ranks them first. Buyers and tenants
search, save and contact listers for free.

Stack: Next.js 16 (App Router, Cache Components) · TypeScript · Tailwind CSS v3 · Neon Postgres ·
Drizzle · Zod 4 · Better Auth · M-Pesa Daraja · Neon Object Storage · Upstash QStash and Redis · Resend.

- Scope and rules: [docs/implementation-plan-v2.md](docs/implementation-plan-v2.md)
- How work is done here (agents and humans): [AGENTS.md](AGENTS.md)
- Slice prompts: [prompts/](prompts/)
- UI design: [design/VerifiedPropertiesKE-Full-UI-Design-System/](design/VerifiedPropertiesKE-Full-UI-Design-System/)

**Status:** S0–S8 are built: foundation, auth, billing schema, listings, images, M-Pesa, billing
UI and card payments, public discovery (search, ranking, home page), and the listing detail page
with saved listings, inquiries, reports and admin moderation. Next: S9 (QStash jobs).

## Setup

```bash
npm install
cp .env.example .env.local   # or .env; both are loaded and .env.local wins
npm run dev                  # http://localhost:3000, component guide at /styleguide
```

Tests and the build run without any env file. Running the app needs `DATABASE_URL` and
`BETTER_AUTH_SECRET` (generate with `openssl rand -base64 48`).

### Hosting: one Cloudflare origin

The site is built for a single Cloudflare Worker on `verifiedproperties.co.ke`, on free tiers
throughout (owner decision 2026-12-23). Cloudflare production is not live until its secrets are
configured, the Worker is deployed and smoke-tested, and the custom domain is approved and
activated. Vercel stays deployed with no domain attached as an emergency rollback only: Hobby is for
personal or non-commercial use, so live paying traffic must not be served from it.

Run the local Worker build with the following npm scripts: dev:vinext, build:vinext, and
start:vinext.

The Worker is configured in cloudflare.config.ts and uses a self-contained Workers Response Store
for public cached data and responses. Listing and avatar URLs select stored WebP variants, so no
request-time image optimizer is configured.

**Images are encoded in the browser.** Workers Free allows 10 ms of CPU per request, which is not
enough to decode a photograph, so `src/lib/storage/encode-image.ts` resizes and encodes every stored
variant client-side and uploads each one to the final key the server signed for it. The server never
decodes: `src/lib/storage/ingest.ts` checks each stored object with a `head` and reads its size out
of the WebP container (`webp-header.ts`). `image-processing.ts` keeps the sharp path for
`npm run db:seed`, the unit tests and a documented fallback; nothing in the request path may import
it. `docs/OPERATIONS.md` records what this changes about the upload trust boundary.

Set NEXT_PUBLIC_APP_URL to https://verifiedproperties.co.ke at build time for production. Runtime
credentials belong in Cloudflare Worker secrets, not cloudflare.config.ts or this repository. Use
docs/OPERATIONS.md under “Hosting: one Cloudflare origin” for the variable list, provider updates,
deployment sequence, health checks, and rollback steps.

### Email and rate limits in development

Without `RESEND_API_KEY` / `EMAIL_FROM`, verification and reset emails are printed to the
`npm run dev` terminal (recipient masked, link shown). Without `UPSTASH_REDIS_REST_*`, rate limits
run in memory. In production (`next start` or the deployed Worker) both are required: the app
refuses to send email or accept sign-ins without them.

### First admin

Sign up and confirm the email, then (operator only):

```bash
ADMIN_CREATE_CONFIRM=yes npm run admin:create -- you@example.com                       # platform_admin
ADMIN_CREATE_CONFIRM=yes npm run admin:create -- you@example.com --role billing_admin
# PowerShell: $env:ADMIN_CREATE_CONFIRM="yes"; npm run admin:create -- you@example.com
```

### Database (Neon)

1. Create a Neon project in `aws-eu-central-1` (Frankfurt), then two branches from `production`:
   `dev` and `test`. The project in use is "Verified Properties KE" (`falling-sky-58396938`).
2. In `.env.local` (or `.env`), from the `dev` branch:
   - `DATABASE_URL`: the **pooled** connection string (host contains `-pooler`), used by the app.
   - `DATABASE_URL_UNPOOLED`: the **direct** connection string (no `-pooler`), used by migrations.
3. Apply migrations: `npm run db:migrate`.
4. For integration tests: set `TEST_DATABASE_URL` to the `test` branch, migrate that branch (run
   `npm run db:migrate` with `DATABASE_URL_UNPOOLED` pointing at it), then
   `npm run test:integration`.
5. **Region:** Neon `aws-eu-central-1` is close to Cloudflare's European colos (and to Vercel
   `fra1`, which `vercel.json` still pins for the rollback deployment). Every query is a network
   round trip, so keep them together: from Kenya, a Singapore database took about 1.4s per query
   against about 0.2s for Frankfurt.
6. **Production:** `DATABASE_URL` is the `production` branch's **pooled** string, held as a Worker
   secret. After a new migration, run `npm run db:migrate` against its direct string too (set
   `DATABASE_URL_UNPOOLED` for that one command), or the live site falls behind.

`drizzle/0000_extensions.sql` enables `pg_trgm`. `0001_core_schema.sql` creates the core tables
and the append-only triggers on the moderation and verification audit logs. `0002_billing.sql`
adds the billing tables, then hand-written SQL that drizzle-kit does not track: append-only and
immutable-terms triggers, the `verified_listers_now` view and `lister_verified_now()`. After
changing `src/db/schema.ts`, run `npm run db:generate` and commit the new migration. CI fails if
schema and migrations disagree.

### Sandbox plans

After migrating, seed the placeholder plans (Starter 3 / Pro 20 / Agency 100 listings, plus
Verification, at KES 1–3 for the Daraja sandbox). Idempotent; operator only:

```bash
PLANS_SEED_CONFIRM=yes npm run plans:seed
# PowerShell: $env:PLANS_SEED_CONFIRM="yes"; npm run plans:seed
```

Real prices are added later as a new plan version, never by editing these rows.

### Photo storage (Neon Object Storage)

Photos live in S3-compatible object storage: Neon Object Storage on the database branch the app
uses (the code also works with Cloudflare R2 by changing the `STORAGE_*` values). Without storage
settings, development stores photos under `.data/storage/` (git-ignored) and serves them through
dev-only routes under `/api/dev-storage/`, which return 404 in production or once storage is set.
Production refuses uploads until storage is configured. Setup, once per branch:

1. On the Neon branch, create two buckets: `listing-photos` (**public_read**, processed photos)
   and `private-uploads` (**private**, verification documents and their temporary uploads).
2. Issue a Neon credential on that branch with `storage:read` and `storage:write`, and set the
   `STORAGE_*` variables (see `.env.example`) as Worker secrets and in `.env.local`. The public
   base URL is `<branch storage endpoint>/listing-photos`.
3. Add a CORS rule on both buckets so browsers can upload directly: `npm run storage:cors -- --fix`
   (`--list` first to see what is set, `--origin <url>` to add a deployed origin). Both need it:
   finished photo and avatar variants are PUT to the **public** bucket and verification documents
   to the **private** one. The public bucket must allow the `cache-control` request header too, or
   its PUTs fail their preflight.

   ```json
   [{ "AllowedOrigins": ["http://localhost:3000", "https://<your-domain>"],
      "AllowedMethods": ["PUT", "GET", "HEAD"], "AllowedHeaders": ["content-type", "cache-control"],
      "MaxAgeSeconds": 3600 }]
   ```

4. Stale `uploads/` in the private bucket are removed by the orphan sweep
   (`src/lib/storage/cleanup.ts`, scheduled in S9), along with unused public variants.

Buckets are branch-scoped: they hold the files for that branch's rows. Since 6 Nov 2026 the live
site uses the **production** branch (database and photos, credential `verifiedpropertieske-prod`).
Local development stays on **dev**, with its own buckets and sample data, so nothing done locally
reaches the live site.

### M-Pesa (S5)

Without Daraja credentials, development uses a **simulator**: set only `MPESA_CALLBACK_TOKEN`
(`openssl rand -hex 24`). STK pushes send nothing to a phone, and `npm run mpesa:simulate` posts a
realistic callback to the running dev server. Production refuses payments until all four Daraja
credentials are set.

```bash
MPESA_PAY_CONFIRM=yes npm run mpesa:pay -- --email you@example.com --plan starter --phone 0712345678
# PowerShell: $env:MPESA_PAY_CONFIRM="yes"; npm run mpesa:pay -- --email ... --plan starter --phone 07...
npm run mpesa:simulate -- --checkout ws_CO_SIM_... [--result success|cancelled|insufficient] [--amount 5] [--receipt CODE]
npm run mpesa:status -- VPK0000012
```

Daraja sandbox: create an app with M-Pesa Express on developer.safaricom.co.ke, set
`MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE=174379` and the sandbox
`MPESA_PASSKEY`, expose the dev server (`cloudflared tunnel --url http://localhost:3000`) and set
`MPESA_CALLBACK_BASE_URL` to the https URL. `npm run mpesa:register-c2b [-- --shortcode 600xxx]`
registers the Paybill callbacks.

Before go-live: apply for Daraja production early, and confirm Safaricom's callback IP ranges
(`MPESA_CALLBACK_ALLOWED_IPS`; production defaults to the community-documented
`196.201.212-214.0/24`).

### Billing pages (S6)

- `/pricing` (public), `/account/billing` (plan, renewal date, usage, invoices and receipts),
  `/account/billing/checkout?plan=pro` (plan picker and payment), and a printable receipt per paid
  invoice. The checkout's "Check your phone" panel polls the payment every 3 s for 2 minutes, then
  shows the Paybill fallback.
- **Upgrade** (higher listing limit) starts when paid; unused days of the current plan become
  extra days on the new one. **Downgrade** is scheduled for the period end with nothing to pay;
  once in force, the lister chooses which listings stay live on the billing page (S9 picks the
  newest after 3 days).
- Receipt emails go to the plan owner (or every agency admin) once per confirmed payment. In
  development without Resend they print to the dev terminal.

### Card payments (Paystack, S6)

Optional. Without `PAYSTACK_SECRET_KEY` the checkout offers M-Pesa only.

1. Sign up at paystack.com (Kenya). In Settings > API Keys & Webhooks copy the **test** secret key
   into `.env.local` as `PAYSTACK_SECRET_KEY=sk_test_...` and restart `npm run dev`.
2. On the checkout choose **Card**. Paystack's test checkout lists its test cards; a successful
   one returns you to "Payment received". The return page verifies the payment itself, so no
   tunnel is needed locally.
3. Webhook (optional locally, required in production): set the webhook URL to
   `https://<host>/api/payments/card/webhook`. Requests without a valid `x-paystack-signature`
   get 401. A live key enforces Paystack's webhook IPs (`PAYSTACK_WEBHOOK_ALLOWED_IPS` overrides).

Before go-live: confirm the Paystack Kenya account is activated for live card payments, and
switch to `sk_live_...` in the hosting dashboard.

### Search and ranking (S7)

- `/properties` is the public search: Buy / Rent / Land, location text, property type, price,
  bedrooms, bathrooms, furnished, parking and "Verified listers only", with chips, sorts and
  pagination (12 per page). The URL is the state: `?mode=rent&q=Nairobi&type=apartment&beds=2`.
  Unknown or malformed values are dropped, never errors. `/how-it-works` explains verification
  and ranking; the disclosure line under the results links to it.
- Public queries (`src/db/queries/public-listings.ts`) read only `published` rows and return only
  the card columns. Exact coordinates, owner and agency ids and contact details never leave SQL.
- **Recommended** ranks verified listers first (`lister_verified_now`), then by a score:
  0.35 location match (pg_trgm) + 0.35 recency + 0.30 quality (photos, filled-in fields). The
  verified tier rotates daily (Nairobi date) within 0.1 score buckets. No lister or agency holds
  more than 3 of the first 20. **Newest** and **Price** are strict, with a "Verified listers" strip
  of up to 3 on page 1. Weights and caps live in `src/lib/search/ranking.ts`.
- The home page shows verified featured listings (5+ photos and a cover, at most 2 per lister,
  6 slots) when any qualify, otherwise the newest. Until paid verification exists (Phase 2)
  nobody is verified, so the strip and featured slots stay empty with real data.
- Cards are not links until the detail page (S8). Seeing listings locally: publish one in the dev
  branch's SQL editor (`update properties set status = 'published', published_at = now(),
  reviewed_at = now() where status = 'pending_review';`) until the moderation queue arrives in S8.

### Listing detail, inquiries and moderation (S8)

- `/properties/[slug]` shows a published listing: gallery (keyboard, swipe and a full-screen
  viewer), facts, amenities, the lister panel and "Request a viewing". Any other status renders
  the not-found page. Because the page streams, that response keeps HTTP 200 with a `noindex` tag
  (Next.js behaviour for `notFound()` after streaming starts).
- **Contact rule:** a verified lister's phone is public. Otherwise the phone and public email
  appear only to a signed-in user after their first inquiry about that listing. The server
  decides; hidden details never reach the page.
- Inquiries need a signed-in user: at most 3 per listing per day, no exact repeats, never on your
  own listing. Listers read them at `/account/inquiries`. Email alerts for new inquiries arrive
  with Phase 2 notifications.
- Hearts on cards and the detail page save to `/account/saved`. Signed-out hearts go to sign-in
  and come back to the same page.
- **Moderation** (platform admins only): `/admin/listings` queue with a review page (approve
  needs the lister's plan to be active; reject needs a reason the lister sees), and
  `/admin/reports` (dismiss, or take down: the listing becomes Rejected with the reason). Every
  decision is written to the append-only `listing_moderation_log`.
- Make yourself a moderator on the dev branch with
  `ADMIN_CREATE_CONFIRM=yes npm run admin:create -- you@example.com`.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js (Turbopack). One `next dev` per project folder |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint CLI (`next lint` no longer exists) |
| `npm test` | Vitest unit tests; `*.integration.test.ts` skip unless `TEST_DATABASE_URL` is exported |
| `npm run test:integration` | Integration tests against the Neon test branch (env from `.env` / `.env.local`) |
| `npm run admin:create` | Operator-only role grant (see First admin) |
| `npm run plans:seed` | Operator-only sandbox plan seed (see Sandbox plans) |
| `npm run mpesa:pay` / `mpesa:simulate` / `mpesa:status` | Dev/sandbox payment tools (see M-Pesa) |
| `npm run mpesa:register-c2b` | Operator: register the Paybill callback URLs with Daraja |
| `npm run db:generate` / `db:migrate` / `db:studio` | Drizzle Kit |

## Structure

```text
src/
  app/                  (auth) sign-in, sign-up, forgot/reset-password;
                        account (overview, onboarding, profile, saved, settings,
                        listings: new → [id]/basics → details → photos → preview); admin;
                        api/auth (GET-only Better Auth callbacks); api/dev-storage (dev only);
                        api/payments (Daraja STK and C2B callbacks); account/billing actions;
                        properties ((search) results, [slug] detail, engagement actions),
                        how-it-works, pricing; admin (overview, listings queue, reports);
                        account/inquiries; styleguide
  proxy.ts              optimistic session-cookie redirect for /account and /admin
  components/ui/        Button (primary/secondary/quiet/ghost/danger), IconButton, Field, Input,
                        Select, Textarea, Badge (VerifiedBadge), Chip, SegmentedControl, ...
  components/layout/    SiteHeader, AccountMenu, MobileMenu, SiteFooter, Logo, PageContainer
  components/auth|account|forms/   form components (useActionState + Server Actions)
  components/listings/  stepper, Basics/Details forms, PhotoManager, ListingImage, plan usage panel,
                        summary, status actions
  components/search/    PropertyCard, SearchBar, FilterPanel, FilterDrawer, SortSelect, ResultsHeader,
                        Pagination, VerifiedStrip, HomeSearch, LocationTiles
  components/listing/   Gallery, Description, FactsList, ListerPanel, InquiryForm, ReportForm,
                        SaveButton
  components/admin/     AdminNav, StatCard, DecisionForms
  db/                   schema.ts, index.ts (Neon HTTP), tx.ts (WebSocket transactions), queries/
  lib/                  auth-config (Better Auth factory), auth, session, roles, rate-limit,
                        email/, validation/, safe-redirect, env, format, kenya, greeting
  lib/billing/          constants, periods (30-day period, 3-day grace), entitlements (canPublish)
  lib/listings/         workflow (lister transitions, material edits, status labels), slug
  lib/search/           search params (parse, canonical URLs, chips), ranking constants, card facts
  lib/storage/          ObjectStore (S3-compatible, dev disk), keys, limits, image processing (sharp),
                        ingest, orphan cleanup
  lib/mpesa/            Daraja client (HTTP, dev simulator), callback guard, payloads, start,
                        settle (callback + STK Query), confirm (one transaction), C2B
scripts/                create-admin.ts, seed-plans.ts (operator only), mpesa-*.ts (dev/sandbox)
drizzle/                SQL migrations
docs/                   implementation plan v2.0
prompts/                one approved prompt per slice
design/                 UI design system and screens
```

## Decisions worth knowing

- **Design** comes from `design/VerifiedPropertiesKE-Full-UI-Design-System/`: Forest `#14833B`,
  Charcoal `#17231D`, Warm canvas `#F7F8F5`, and a **90% CSS root** (14.4px body). Touch targets
  stay 44px (px-based). Form-control borders use a darker grey (`#8C968F`) for 3:1 contrast, and
  warning text uses `#8A5206`.
- **Auth** is Better Auth on our own tables. Sign-in, sign-up, resets and account changes run
  through rate-limited Server Actions; `/api/auth` serves GET callbacks only. Email verification is
  required before a session exists. Roles come only from server allowlists (`buyer_tenant` at
  sign-up, `agent`/`owner` from the listing profile) or the operator script.
- **Money** is whole shillings: `properties.price_kes` is `bigint`, capped at
  `Number.MAX_SAFE_INTEGER`. `formatKes` rejects fractions.
- **The verified badge is never stored.** No profile or listing column holds it. The
  `verified_listers_now` view (and `lister_verified_now()`, read by `isListerVerified()`) derives
  it from an approved, unexpired review plus a verification subscription and a listing plan that
  are each paid up or within 3 days of grace. Search ranking joins the view; nothing in
  TypeScript re-implements the rule. `VerifiedBadge` always reads "Profile verified".
- **Billing data model** (plan §4, §6): versioned `plans` whose price and limit are immutable by
  trigger; one live `subscription` per owner and kind; `invoices` numbered `VPK0000001` (fits
  Daraja's 12-character account reference) with immutable amounts; `payments` with unique
  CheckoutRequestID and M-Pesa receipt; append-only `payment_events` and `billing_audit_log`.
- **Listing pool:** a lister in an agency (`lister_profiles.agency_id`) uses the agency's plan and
  shares its limit; everyone else uses their own plan. Published and pending-review listings use
  a slot. Publishing or un-pausing needs a paid-up plan; during grace, live listings stay up but
  nothing new goes live (`getPublishEntitlement()` in `src/db/queries/billing.ts`).
- **Listing management** (plan §9): drafts save step by step and may be incomplete; Submit
  checks the stored listing and at least one photo (`parseSubmission`), then the owner's plan
  under a per-pool advisory lock. Verified owners publish at once; everyone else goes to
  `pending_review`. Only the owner or an agency admin of the listing's agency can manage it
  (`manageableBy`). Status, owner, agency and slug are never read from forms. A material edit
  (title, description, category, type, location, or a new photo) by an unverified owner sends a
  published listing back to review and turns a paused one into a draft.
- **Photos** (plan §9): the browser uploads straight to the **private** bucket through a 5-minute
  presigned URL; file bytes never pass through a Server Action. The server then checks the real
  type from the bytes (JPEG, PNG, WebP), size (8 MB) and dimensions (800 × 600 minimum), and
  re-encodes with sharp into 480/960/1600 px WebP in the **public** bucket, which drops all EXIF
  and GPS data. Keys are generated (`listings/<listing>/<image>-<width>.webp`), never taken from
  file names. Up to 20 photos per listing, counted under a row lock; every photo needs a
  description (alt text). `ListingImage` picks the variant per width with a `next/image` loader,
  so there is no runtime image optimisation.
- **Payments** (plan §4): the client sends only a plan code and phone; price, plan and owner come
  from the database. A payment is confirmed only when the STK callback (which alone carries the
  receipt and amount) and STK Query agree; `confirmPayment` then marks it paid, extends the
  subscription 30 days (an early renewal stacks onto the current end) and restores billing-paused
  listings newest first, in one transaction under row locks. A replayed callback finds the payment
  already confirmed; amount mismatches and disagreements are flagged and activate nothing. Every
  callback, query and status change is appended to `payment_events`. Callback routes
  (`/api/payments/...`, no "mpesa" in the path) need a secret path token (else 404) and, where
  enforced, an allowlisted IP (else 403). Paybill (C2B) payments match the invoice number and
  amount exactly; STK Query can't check them, so S9's reconciliation is the second check.
- **Featured is computed**, so there is no `featured` column for a client to set.
- **Listing status `paused`** means the plan lapsed past grace or the listing is over the plan
  limit. Only `published` is public.
- **Location privacy:** exact coordinates live in `exact_*` columns that public queries must
  never select. PostGIS arrives in Phase 3.
- **Audit logs are append-only** at the database level: a trigger rejects UPDATE and DELETE.
- **Neon HTTP driver** for normal queries; `withTransaction()` (WebSocket pool) for multi-step
  atomic writes.
- **Cache Components is on:** request-time data (session, search params) renders inside
  `<Suspense>`.
