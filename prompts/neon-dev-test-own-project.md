# Move the dev, test and e2e databases to their own Neon project

## Goal

Stop local development and test runs from spending production's compute. Today the `dev`, `test`
and `e2e` branches live in the production Neon project `falling-sky-58396938`, and Neon's Free plan
gives **100 CU-hours per project per month**, shared by every branch in it. When the allowance ran
out on 2026-12-21, production went down with it until the 2027-01-01 reset.

After this change, production (`br-mute-star-b92vpkso`) is the only working branch in
`falling-sky-58396938`, and dev, test and e2e run in a new project with their own 100 CU-hours. No
application code changes. Only env files, docs and the Neon resources change.

## References read

- `AGENTS.md` §7 (migrations: `npm run db:generate`, commit, apply to every database), §9
  (commands: `db:migrate` uses `DATABASE_URL_UNPOOLED`; `db:seed` with `SEED_CONFIRM=<endpoint>`;
  `admin:create`; `test:integration` against the Neon test branch).
- `docs/OPERATIONS.md`: the compute budget ("Expected active hours … local `npm run dev` and test
  runs, because the `dev` and `test` branches share the project's allowance"), the quota note
  (allowance is per project, not per organisation), §8 e2e (branch `br-ancient-recipe-b99mstln`,
  child of `dev`, reset from its parent through the Neon API), and storage CORS (done per branch).
- `prompts/neon-storage-and-compact-hero.md`: object storage buckets are **branch-scoped**. The dev
  buckets `listing-photos` (public read) and `private-uploads` (private) live on the dev branch,
  with a credential scoped to that branch and CORS for localhost.
- Memory notes: Neon restore once swapped production (always `finalize: false`), and the region is
  Frankfurt.

## Existing code and config inspected

- `.env`: `DATABASE_URL` and `DATABASE_URL_UNPOOLED` point at the dev endpoint
  `ep-weathered-cloud-b9h4jvv4` (branch `br-ancient-pine-b91b3kvl`); `TEST_DATABASE_URL` at
  `ep-frosty-sun-b96cfi03`.
- `.env.local`: `E2E_DATABASE_URL` and `E2E_DATABASE_URL_UNPOOLED` (e2e endpoint
  `ep-super-base-b9lh695m`); `STORAGE_*` for the dev buckets; `PROD_DATABASE_URL_UNPOOLED`, which
  stays as it is. `NEON_API_KEY`, `E2E_NEON_PROJECT_ID` and `E2E_NEON_BRANCH_ID` are documented
  but not set, so e2e runs use `E2E_SKIP_RESET=yes` today.
- `.env.production.local` also carries dev database strings (it is not production; see memory). It
  gets the new dev strings too, so nothing still points at the old branches.
- `.github/workflows/ci.yml` uses its own throwaway Postgres 16 container, so CI is unaffected.
- `e2e/support/neon.ts` resets the e2e branch from its parent only if the branch is named `e2e` and
  owns the expected endpoint. `e2e/support/env.ts` refuses any endpoint that matches dev, test or
  production. Neither hardcodes a project id.
- `scripts/seed.ts`: the SAMPLE seed, including the sandbox plans (`src/db/seed/sandbox-plans.ts`),
  guarded by `SEED_CONFIRM=<endpoint>` and refusing `NODE_ENV=production`.
- Migrations: 16 files in `drizzle/`. The only extension is `pg_trgm` (no PostGIS).

## Decisions and assumptions

1. **New project:** `verifiedpropertieske-dev`, region **AWS Frankfurt (`aws-eu-central-1`)** like
   production, on the same Postgres major version as production (read it in the console). Free
   plan.
2. **Branches in the new project:** the default branch is the dev database (name it `dev`). `test`
   and `e2e` are children of `dev`, created **after** the migrations so they inherit the schema.
   `e2e` must be a child of `dev` and named `e2e`, or the reset guard refuses it.
3. **Start fresh; don't copy dev data.** The old dev branch is suspended until 2027-01-01, and its
   data is SAMPLE seed plus throwaway accounts. The new dev gets every migration, the SAMPLE seed
   and a platform admin. The old dev test accounts (ux-check / photo-check) are recreated only if
   wanted. *Alternative, if any dev data matters:* wait for the reset and `pg_dump` the old dev
   branch into the new one.
4. **Dev photo storage moves too.** Enable object storage on the new `dev` branch, create
   `listing-photos` (`public_read`) and `private-uploads` (`private`), mint a credential scoped to
   storage read/write on that branch only, and apply the same CORS as the old dev buckets
   (localhost:3000, 127.0.0.1:3000, methods PUT/GET/HEAD). Then update `STORAGE_*` in `.env.local`.
   Old dev photos are not copied: the fresh seed doesn't reference them.
5. **Who does what.** The Neon connector isn't authorised in this session and `NEON_API_KEY` isn't
   on disk, so **the owner creates the project, branches, storage and credential in the Neon
   console** and puts the connection strings and keys into the env files themselves. Claude never
   reads or prints secret values. If the owner authorises the Neon connector (`/mcp`), Claude can
   do the console steps instead, and still never touches `falling-sky-58396938`.
6. **The old branches are deleted last, only on explicit approval,** after the new setup has passed
   every check: `e2e` (`br-ancient-recipe-b99mstln`) first, because it is a child of `dev`, then
   `test` (the branch owning `ep-frosty-sun-b96cfi03`), then `dev` (`br-ancient-pine-b91b3kvl`).
   Deleting dev also deletes its buckets. Before each delete, read the branch id back and confirm it
   is **not** `br-mute-star-b92vpkso`. Never call restore on any branch of the production project.
7. Production, its buckets, the Worker secrets, QStash schedules and Paystack are untouched.

## Files likely to change

- `.env`: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL` (owner pastes; gitignored).
- `.env.local`: `E2E_DATABASE_URL`, `E2E_DATABASE_URL_UNPOOLED`, `STORAGE_*`, and optionally
  `NEON_API_KEY`, `E2E_NEON_PROJECT_ID`, `E2E_NEON_BRANCH_ID` (owner pastes; gitignored).
- `.env.production.local`: the same dev database strings (gitignored).
- `docs/OPERATIONS.md`: the compute budget paragraph (dev and test no longer share production's
  allowance), the quota note, §8 e2e (new project and branch ids, `E2E_NEON_PROJECT_ID`), the
  storage CORS note, and a short "Databases" list: which project and branch serves which purpose.
- `.env.example`: comments only, if it names the old branches.
- Memory notes (Neon region, outage note) after the move.

## Implementation requirements

The owner does steps 1–4. Claude does 5–9 and step 10 only on approval.

1. Owner: create project `verifiedpropertieske-dev` (Frankfurt, production's Postgres version).
   Rename its default branch to `dev`.
2. Owner: on `dev`, enable object storage, create the two buckets and a credential scoped to
   storage read/write on `dev`.
3. Owner: put the new dev pooled and direct strings in `.env` and `.env.production.local` as
   `DATABASE_URL` and `DATABASE_URL_UNPOOLED`, and the storage values in `.env.local`.
4. Claude: confirm, by host label only, that `DATABASE_URL_UNPOOLED` now names a new endpoint, and
   not `ep-weathered-cloud-b9h4jvv4` or production's `ep-summer-morning-b9otl4v9`.
5. Claude: `npm run db:migrate`, then check that all 16 migrations are recorded.
6. Claude: `npm run db:seed -- --dry-run`, then `SEED_CONFIRM=<new endpoint> npm run db:seed`, then
   `npm run admin:create -- <owner's admin email>` with `ADMIN_CREATE_CONFIRM=yes` (owner supplies
   the email).
7. Claude: apply CORS to the new dev buckets with the existing storage CORS script, as done for the
   old dev branch, and read it back.
8. Owner: create `test` and `e2e` as children of `dev` (now migrated and seeded), and paste
   `TEST_DATABASE_URL` into `.env` and both `E2E_*` strings into `.env.local`. Optionally add a
   `NEON_API_KEY` and the two `E2E_NEON_*` ids so e2e runs reset themselves.
9. Claude: update the docs listed above, commit and push. Docs only, so no Worker deploy.
10. **On approval only:** delete the old `e2e`, `test` and `dev` branches from
    `falling-sky-58396938`, in that order, with the guard in decision 6.

## Security requirements

- No secret value is read aloud, printed, logged or committed. Host labels (`ep-…`) are fine to
  show.
- Nothing in `falling-sky-58396938` changes except the three deletions in step 10, which need
  explicit approval. `br-mute-star-b92vpkso` and its buckets are never touched.
- The new storage credential is scoped to the new `dev` branch only.
- `.env*` files stay gitignored; check `git status` shows none of them before each commit.

## Acceptance criteria

- `npm run dev` on :3000 serves the seeded SAMPLE listings from the new dev endpoint, and a photo
  upload on a sample listing works (bucket and CORS).
- `npm run test:integration` connects to the new test endpoint (no quota error) and its results are
  reported in full. Note whether the 15 receipt, invoice and notification failures seen on PGlite
  on 2026-12-30 also happen here.
- `npm run e2e` (with `E2E_SKIP_RESET=yes` unless the Neon API key is set) runs against the new e2e
  endpoint.
- The env files point at no endpoint of `falling-sky-58396938` except the
  `PROD_DATABASE_URL_UNPOOLED` / `PROD_STORAGE_*` entries that are meant to.
- After step 10, `falling-sky-58396938` lists only the production branch.
- The live site is unaffected throughout (it is down until 2027-01-01 for the quota anyway; this
  change must not touch it).

## Checks to run

- `npm run typecheck`, `npm run lint` and `npm test` (unchanged code; they confirm nothing broke).
- `npm run test:integration` against the new test branch.
- `npm run e2e -- e2e/journey.spec.ts` as a smoke run on the new e2e branch.
- No `npm run build` is needed: no route, config or server module changes.

## Manual test steps after implementation

1. `npm run dev`, open <http://localhost:3000/properties>: the SAMPLE listings appear.
2. Sign in as the new platform admin and open the admin pages.
3. Edit a sample listing and upload one photo. It shows on the listing, served from the new dev
   bucket.
4. `npm run test:integration`: no `exceeded the quota` errors.
5. In the Neon console, the new project's Usage page shows this activity, and
   `falling-sky-58396938`'s doesn't move from local work.
