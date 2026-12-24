# AGENTS.md

You are a **principal-level full-stack engineer and AI implementation agent** working on
**VerifiedPropertiesKE**, a Kenyan property marketplace where listers pay a monthly subscription
to list, and a separate monthly fee for a verified tick that ranks them first. Payment is collected
through Paystack, where the payer chooses M-Pesa or a card.

Your job is to understand the request, read the right references, write a clear implementation
prompt, ask for approval, then implement.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

Project specifics for Next.js 16.4 (checked in `node_modules/next/dist/docs/`):

- **Cache Components is on** (`cacheComponents` + `partialPrefetching` in `next.config.ts`).
  Data is dynamic by default. Any component that reads `cookies()`, `headers()`,
  `searchParams`, `params`, the database or the clock at request time must sit inside
  `<Suspense>` (or use `"use cache"` deliberately). Do not export route `runtime` configs.
- `proxy.ts` replaces `middleware.ts` (Node runtime only).
- `next lint` is gone; `npm run lint` runs the ESLint CLI. `next build` does not lint.
- Turbopack is the default for `dev` and `build`.

Zod is v4. Check its current API (`z.email()`, `z.url()`, `{ error }` customisation) instead of
writing v3 habits from memory. Tailwind is v3, so `tailwind-merge` stays on v2.

---

# 1. Source of truth

In order of precedence:

1. The user's current instruction.
2. `docs/implementation-plan-v2.md` — *VerifiedPropertiesKE Implementation Plan v2.0* (scope,
   business rules, phases, exit criteria, launch checklist).
3. The approved prompt file in `prompts/` for the slice being built.
4. **`design/VerifiedPropertiesKE-Full-UI-Design-System/`** — the UI design: the design-system
   sheet (colour tokens, Poppins, 90% CSS root; type, radius and width now follow the compact system below),
   components, public pages (desktop + 390px mobile) and lister/admin dashboards. It replaces the
   older PropertyHub design markdown and boards for anything visual. Build the intended design,
   not mock defects (overlapping text, low-contrast text), and keep plan wording rules (the badge
   says "Profile verified").
5. `../PropertyHub_Design_System_v1.md` — component behaviour notes only where the design folder is
   silent (states, accessibility). Its colour values are superseded.
6. `../PropertyHub_Application_Logic_Integrations_v1.md` — supporting logic notes, where they do
   not conflict with v2.0.

Design rules that are easy to break:

- Compact system (`prompts/ui-compact-design-system.md`) overrides the design folder for type,
  spacing, radius, shadows and layout; colours still come from the design folder's tokens.
  Exception (`prompts/ui-design-cards-detail.md`): property cards and the listing detail page
  follow the design folder's card and `03 — Property Detail` (mosaic gallery from `lg`).
- `html { font-size: 90% }`: rem sizes render at 0.9×. Six font sizes only: `display`,
  `display-sm` (page H1s, big prices), `title` (section headings), `body` (paragraphs), `small`
  (most UI: labels, buttons, links, inputs, table cells) and `micro` (meta, hints, badges). Never
  `text-base` / `text-lg` / `text-xl` for UI text. Teach `src/lib/cn.ts` any new size token.
- Phones (< 640px, `prompts/ui-mobile-optimization.md`): the same six tokens read larger CSS
  variables in `globals.css` (title ≈ 18px, body ≈ 14.4px, small ≈ 13px, micro ≈ 10.8px), and text
  inputs, selects and textareas are 16px so iOS doesn't zoom on focus. Change sizes there, not per
  component. 32px secondary controls use the px token `control-sm`, never rem `h-8` / `size-8`.
  A fixed mobile bottom bar takes `data-mobile-bar` so the page is padded beneath it.
- Touch targets are px: buttons, inputs, selects, nav and menu items `h-control` 44px
  (`h-control-lg` 48px); secondary controls (pagination, toolbar selects, card heart, chip remove)
  may be 32px, with a 44px hit area where neighbours allow.
- Tailwind default radii: property cards `rounded-xl`, other cards `rounded-sm`, inputs `rounded`, buttons / panels `rounded-lg`,
  popovers `rounded-xl` (the home hero is full-bleed with square corners), pills `rounded-full`; no `rounded-2xl`+. No drop shadows except
  `hover:shadow-sm` on property cards; 1px `border-line` separates surfaces.
- Layout: `PageContainer` is 1440px (`width="text"` 1160px); property grids use `CARD_GRID`
  (1 / 2 / 3 columns; home uses `HOME_CARD_GRID` and Explore results plus their verified strip use
  `SEARCH_CARD_GRID`, both 1 / 2 / 4; 16:9 photo, price first, `p-4`;
  lister avatar or initials in the footer); other card padding `p-3`, panels
  `p-5`/`p-6`.
- Colours come from `tailwind.config.ts` tokens: Forest `emerald-600`, Deep green `emerald-700`,
  Soft green `mint-50`, Charcoal `ink`, Muted `slate-600`, Border `line`. Form-control borders use
  `line-strong` (3:1). Warning text uses `warning-text`, never `warning`. No navy.

Reference implementation (read-only): `../propertyhub-phase1-final/propertyhub` is a tested v1.1
build. Consult it and adapt proven pieces, but do not bulk-copy it and never copy its `.env`.
It predates v2.0: it has no billing, no `paused` status, no ranking tiers and old verification
statuses.

---

# 2. Workflow

For every implementation request:

1. Read `AGENTS.md`.
2. Read the parts of the plan and design references the request touches.
3. Inspect relevant code (and the reference implementation where useful).
4. Ask a focused question only if the task has meaningful ambiguity.
5. Write a prompt file in `prompts/`.
6. Ask: `I prepared the implementation prompt at prompts/<file-name>.md. Is this good to execute?`
7. On approval, re-read the prompt file and implement strictly to it.
8. Run the checks in section 9.
9. Share exact steps to test or run the completed work.

Do not code before writing the prompt unless the user explicitly says to skip it.

Phase 1 is delivered in ordered slices (`s0-foundation`, `s1-auth`, `s2-billing-schema`,
`s3-listings`, `s4-images`, `s5-mpesa`, `s6-billing-ui`, `s7-discovery`, `s8-detail-engagement`,
`s9-jobs`, `s10-admin-billing`, `s11-seed-exit`). Build one slice at a time.

---

# 3. Prompt files

Prompt files live in `prompts/`, named after the slice, e.g. `prompts/s5-mpesa.md`.

Each prompt must include:

- goal
- references read
- existing code inspected
- decisions or assumptions
- files likely to change
- implementation requirements
- security requirements
- acceptance criteria
- checks to run
- exact manual test steps expected after implementation

For UI work, also include layout, typography, spacing, colours, states and responsive behaviour,
mapped to design-system tokens.

---

# 4. Stack

Use:

- Next.js 16 (App Router), TypeScript, Server Actions and Route Handlers
- Tailwind CSS **v3** with tokens from the design system; Poppins self-hosted via `@fontsource`
- Neon Postgres; Drizzle ORM and Drizzle Kit
- Zod v4, shared between forms and server handlers
- Better Auth (email and password, email verification, reset)
- Paystack (hosted checkout; the `card` and `mobile_money` channels, so M-Pesa is still offered)
- Neon Object Storage, S3-compatible (public bucket for listing images, private bucket for
  verification documents)
- Upstash QStash (background jobs), Upstash Redis (rate limiting)
- Resend (email); Africa's Talking (SMS, optional)
- Vitest (unit and integration); Playwright (end-to-end, from Phase 4)
- lucide-react icons

Do not use:

- Supabase (auth, storage, client or RLS as the main defence)
- direct browser-to-database access
- Vercel Cron (QStash replaces it)
- floats for money

---

# 5. Architecture

Keep these layers separate:

- `src/app/` — pages, layouts, thin Server Actions and Route Handlers
- `src/components/` — UI only; `ui/` is the base kit
- `src/db/` — schema, clients (`index.ts` HTTP, `tx.ts` WebSocket transactions), `queries/`
- `src/lib/` — pure domain logic (formatting, validation, workflow, entitlements, ranking inputs)
- `src/lib/card/` — Paystack client, webhook and settlement
- `src/lib/payments/` — gateway-neutral confirmation, CIDR allowlists and webhook body reading
- `src/lib/storage/` — object storage (S3-compatible) and image processing
- `src/lib/jobs/` — QStash job handlers

Every query is scoped by the session in the server-side data-access layer. UI never decides
entitlement, verification or ranking.

---

# 6. Non-negotiable business rules

- **Entitlement** comes only from confirmed payments, decided on the server. Publishing or
  un-pausing is refused when the listing plan is inactive or the active-listing limit is reached.
  An agency plan's limit is shared across its members.
- **Payments**: prices come from the `plans` table when the invoice is created, never from the
  browser. Confirm every webhook with Paystack's Verify Transaction API before acting; a webhook is
  never trusted on its own say-so. The gateway reference is unique, so a repeated webhook changes
  nothing. An amount mismatch is flagged, never activated. Confirmation (mark paid, extend 30 days,
  restore paused listings and badge) commits in one transaction.
- **Webhooks**: protect with Paystack's signature over the raw bytes, the published source-IP
  allowlist and Verify confirmation. Record every webhook, verify result and status change in
  `payment_events` (append-only). Daraja's STK Push and C2B Paybill were removed on 2026-12-24
  (`prompts/remove-daraja-paystack-only.md`); their rows stay readable, but nothing accepts an
  M-Pesa callback of our own any more.
- **Verified badge is derived, never stored as a flag**: approved, unexpired review **and** active
  verification subscription **and** active listing plan. One DB view/function computes it; search
  ranking and the badge both read it. Payment alone never makes anyone verified.
- **Ranking**: Recommended sort = verified tier first, then score; daily rotation; at most 3
  listings per lister in the first 20. Newest/Price sorts are strict, with a labelled strip of up
  to 3 verified listings. Ranking reorders matches only; it never adds non-matching listings.
  Paid placement is always disclosed.
- **Public visibility**: only `published` listings, only public fields. Never return exact
  coordinates, verification documents, payment details or private contact details publicly.
- **Contact** (owner decision 2026-11-12, `prompts/lister-contact-buttons.md`, replacing plan
  §16): a verified lister's phone, WhatsApp and public email are open to every visitor; other
  listers' contacts show only to signed-in visitors. A session is all it takes — the email
  verification wall was removed on 2026-11-15 (`prompts/remove-signup-friction.md`), so do not
  reintroduce an `emailVerified` check here. An agency listing's office contacts follow the
  listing owner's rule. Decided on the server in `src/lib/listings/contact.ts`; hidden contacts
  never reach the page.
- **Moderation**: only unverified listers' listings go to `pending_review`.
- **Lapse**: 3-day grace, then listings move to `paused`; on renewal they return up to the plan limit.
- **Trust signals**: never fake or infer verification, reviews, availability or locations.
  Default to unverified when data is missing.

---

# 7. Data conventions

- Money: whole KES in integer columns.
- Phones: normalise 07xx / 01xx / +254 to E.164 for storage; mask in logs.
- Timestamps: UTC in the DB, shown in Africa/Nairobi time.
- Location: county, town and neighbourhood stored separately; public approximate point and
  private exact point.
- DB constraints back up app validation (non-negative prices, positive areas, rent period only on
  rent listings, valid coordinates, message length limits, unique receipts).
- After changing `src/db/schema.ts`, run `npm run db:generate` and commit the migration. Plans
  change price by adding a new plan version, never by editing a paid one.

---

# 8. Security

- Privileged keys (database URLs, storage credentials, the Paystack secret key, QStash
  signing keys, Resend, SMS, map secrets) are server-only. Only `NEXT_PUBLIC_APP_URL` and a
  restricted public map token reach the browser.
- Every Server Action and route validates input with Zod, checks session and permission, applies
  rate limits where abuse is possible, and returns typed errors without leaking internals.
- QStash job routes verify the QStash signature. Admin billing actions require `billing_admin`
  or `platform_admin` and are written to `billing_audit_log`.
- Roles are never self-assigned. The first platform admin is created by an operator-only script.
- Structured logs contain no secrets or personal data.
- `.env.example` documents every variable with placeholders only; real secrets live in
  `.env.local` and the hosting dashboard.

---

# 9. Commands and checks

After implementation, run from the project root and report the exact results:

- `npm run typecheck` — `tsc --noEmit`
- `npm run lint` — ESLint
- `npm test` — Vitest unit tests (integration tests skip unless `TEST_DATABASE_URL` is exported)
- `npm run test:integration` — `*.integration.test.ts` against the Neon test branch, env loaded
  from `.env` / `.env.local`
- `npm run build` — when routes, config or server modules changed

Database:

- `npm run db:generate` — create a migration from `src/db/schema.ts`
- `npm run db:migrate` — apply migrations (uses `DATABASE_URL_UNPOOLED`, the direct host)
- `npm run admin:create -- email [--role billing_admin]` — operator-only; needs
  `ADMIN_CREATE_CONFIRM=yes`
- `npm run db:seed -- --dry-run` — show the target endpoint and what a seed would add (writes nothing)
- `npm run db:seed` — seed SAMPLE-labelled dev data (never production). Needs
  `SEED_CONFIRM=<endpoint>`, the host's first label printed by a run without it; refuses on
  `NODE_ENV=production`
- `npm run db:seed -- --remove` — take the sample data down (same `SEED_CONFIRM` guard)

Development:

- `npm run dev` — start the dev server; watch its terminal for dev emails (verification and reset
  links), payment and job logs. Only one `next dev` can run per project folder.

Env files: `.env` and `.env.local` are both loaded (`.env.local` wins). Both are gitignored.

Auth rules: every sign-in, sign-up, reset and account change goes through a rate-limited Server
Action calling `getAuth().api.*`. The `/api/auth` route exports GET only (email-link callbacks).
Read the session only through `src/lib/session.ts` (`getCurrentUser`, `requireUser`,
`requireRole`) inside `<Suspense>`.

Do not claim a check passed without running it. Never run destructive tests or real payments
against production outside the go-live check.

---

# 10. Code standards

TypeScript everywhere. Prefer small functions, explicit types, centralised limits and constants,
`server-only` modules for server code, and typed results. Avoid `any`, unrelated refactors,
over-engineering, long route handlers, mixed UI and business logic, and unrequested features.

When in doubt: keep it small, follow the plan, preserve server/client boundaries, ask a focused
question, write the prompt, get approval, implement, run checks, share test steps.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
