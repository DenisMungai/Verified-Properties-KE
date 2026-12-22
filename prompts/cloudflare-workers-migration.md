# Cloudflare Workers hosting migration

## Goal

Move VerifiedPropertiesKE from Vercel hosting to a reproducible Cloudflare Workers deployment using vinext for this Next.js 16 application. Serve verifiedproperties.co.ke as the canonical production domain, with www.verifiedproperties.co.ke redirected or otherwise consistently canonicalized. Keep the existing Vercel deployment available until Cloudflare production has been verified and the domain cutover succeeds.

## References read

- AGENTS.md, including the required prompt approval workflow and Next.js 16.4 project rules.
- docs/implementation-plan-v2.md, especially stack, hosting, security, and launch requirements.
- docs/OPERATIONS.md, especially production host, environment, callbacks, and operational checks.
- README.md, especially deployment and production configuration.
- Installed Next.js 16.4.3 docs: node_modules/next/dist/docs/01-app/01-getting-started/17-deploying.md and node_modules/next/dist/docs/01-app/02-guides/deploying-to-platforms.md.
- Cloudflare's current Next.js guide and its Vercel-to-Workers vinext migration guide: https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/ and https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/nextjs/.
- Cloudflare's upstream vinext migration skill: https://github.com/cloudflare/vinext/blob/main/.agents/skills/migrate-to-vinext/SKILL.md.

## Existing code and deployment inspected

- Next.js 16.4.3, React 19.3, TypeScript, npm (package-lock.json), App Router under src/app/, Server Actions, Route Handlers, Cache Components, and proxy.ts conventions from the project rules.
- package.json, next.config.ts, vercel.json, .github/workflows/, .env.example, README.md, and production operations documentation.
- Server-side code uses @neondatabase/serverless, Drizzle, Better Auth, Upstash Redis/QStash, Resend, AWS S3-compatible storage, sharp, node:crypto, and server-only environment variables.
- next/image is used with custom loaders in listing/avatar components; public listing data uses the "use cache: remote" directive and revalidateTag.
- The active Cloudflare zone verifiedproperties.co.ke delegates correctly to bryce.ns.cloudflare.com and meera.ns.cloudflare.com, but the zone currently has zero DNS records.
- Cloudflare has a Worker named verified-properties-ke with an active deployment and workers.dev enabled. Its current public URL is https://verified-properties-ke.mungaidenis45.workers.dev; no custom hostname or route is configured. The inspected Worker settings show only assets and self-reference bindings and no secret bindings, so do not assume it contains the production app or its configuration.
- The project documentation says the production app currently runs at https://verifiedpropertieske.vercel.app in Vercel project verified-properties-ke.

## Decisions and assumptions

- Use vinext on Cloudflare Workers, the current Cloudflare-recommended Next.js path. Do not use Pages for this full-stack application and do not use wrangler setup (it selects OpenNext).
- Keep Next.js app routes and local next dev / next build available. Use Cloudflare's cloudflare.config.ts and supported cf / vinext commands rather than introducing a Wrangler configuration.
- First run npx vinext check and inspect its full report. Stop and report any critical incompatibility before applying migration changes. In particular, validate Cache Components / "use cache: remote", Server Actions, custom next/image loaders, sharp image processing, crypto, Neon connectivity, and every production Route Handler.
- Derive cache and image setup flags from the checked-in app and vinext compatibility results. Do not enable caching for private or session-bound responses. Preserve tag invalidation behavior for public listing caches. Treat sharp as a possible Worker incompatibility; replace or isolate it only as narrowly as required and retain server-side validation and image safety.
- Owner selected Worker-compatible WASM image codecs; keep verification documents in the existing private object-storage bucket. Use the self-contained Workers Response Store for the existing remote cache tags. The listing/avatar components already use stored WebP variants and the home hero is a bundled asset, so select no request-time image optimizer.
- Cloudflare Workers lack the ImageData global expected by jSquash; add and test a small structural polyfill before codec initialization. Enforce an 8-megapixel input cap for Worker WASM processing to stay within isolate memory limits. Leave the Node.js/Vercel sharp implementation available as a rollback path.
- Never copy values from .env, .env.local, or Vercel into source files, logs, or chat. Do not assume existing Cloudflare Worker variables/secrets are configured. Produce a checklist of the exact required production variable/secret names, and use Cloudflare's secret mechanism for credentials.
- Keep Vercel and its deployment intact as a rollback path. Do not remove Vercel configuration unless the migration makes a specific setting obsolete and records the reason.
- Cloudflare DNS is currently empty. Only create/update records needed for the chosen Workers custom-domain setup; preserve any future non-web records if present when implementing. The apex should be canonical. Make www behavior explicit and test it.
- Do not run real M-Pesa transactions, alter production data, run database migrations, or expose secrets.

## Files likely to change

- package.json and package-lock.json for vinext/Vite dependencies and Cloudflare development/build/start/deploy scripts.
- cloudflare.config.ts, vite.config.ts, and tsconfig.json as generated/required by vinext.
- ESLint ignore configuration for generated Cloudflare/vinext build output.
- Narrow runtime changes for Workers compatibility only if the compatibility report/build demonstrates they are needed (likely image processing and environment access).
- .env.example, README.md, and docs/OPERATIONS.md to describe Cloudflare configuration, production secret names, deployment, health checks, callbacks, rollback, and the continued Vercel rollback deployment.
- prompts/cloudflare-workers-migration.md only if implementation decisions materially change.

## Implementation requirements

1. Run the vinext compatibility check before changing application or deployment code; record results and stop on critical incompatibilities.
2. Initialize vinext for Cloudflare Workers using the existing Worker name verified-properties-ke. Read every generated/changed file and adapt it to the current project conventions.
3. Preserve existing routes, auth/session behavior, secure server boundaries, Cache Components rules, R2-compatible storage, database access, background jobs, payment callbacks, and Sentry handling. Document any unsupported behavior instead of silently dropping it.
4. Ensure all runtime secrets and settings required by src/lib/env.ts and related server integrations are represented by a complete Cloudflare configuration checklist. Public build-time values such as NEXT_PUBLIC_APP_URL must be set for the Cloudflare build and must use https://verifiedproperties.co.ke in production.
5. Ensure Better Auth, email links, listing/message URLs, payment callback URLs, M-Pesa IP checks, QStash signature checks, and storage CORS/origin allowlists use the Cloudflare production origin. Clearly identify manual provider-side changes that cannot be safely automated from this repository.
6. Add repeatable local vinext development and production-build/start commands while retaining normal Next.js development commands.
7. Add deployment documentation with a dry-run step, required secrets/configuration, custom-domain setup, health checks, and rollback to the still-live Vercel deployment.
8. Do not deploy to production, change Cloudflare DNS/custom-domain bindings, disable Vercel, or make provider-side changes until the compatibility report and local production checks pass and all required production settings are available. If an external production action remains, present the completed artifact and ask for that action as a separate final approval.

## Security requirements

- Keep database, auth, Daraja, QStash, Resend, Upstash, storage, and Sentry upload credentials server-only. Never add secret values to tracked files, browser bundles, command output, or logs.
- Preserve per-action/route authentication, authorization, rate limiting, input validation, and existing payment callback checks.
- Do not loosen storage CORS, callback IP validation, TLS, or Cloudflare zone security to make deployment pass.
- Avoid caching private or personalized pages/actions. Public caches must only contain public listing fields.
- Keep production data on its current Neon branch; do not seed, migrate, or reset it during hosting setup.

## Acceptance criteria

- npx vinext check completes and its findings are recorded; critical findings are resolved or migration stops for user direction.
- The project retains working npm run dev, typecheck, and lint commands.
- Cloudflare vinext development runs and the built production Worker starts locally.
- Smoke checks cover home, explore/search, property detail, login, account route protection, an authenticated action where a test session is available, /api/health, and payment/job Route Handler signatures without sending real payments or jobs.
- No secrets are printed, committed, or exposed to client code.
- Documentation lists required Cloudflare production variables/secrets, exact deploy and rollback steps, and external integration updates still required.
- No production Worker deployment, DNS edit, custom-domain activation, Vercel deactivation, or production database mutation occurs before explicit final approval.

## Checks to run

- npx vinext check (first; stop on critical findings).
- npm run typecheck
- npm run lint
- npm test
- npm run build (preserve the existing Next.js build).
- vinext development, build, and local production start commands added by the migration.
- Follow the app's AGENTS.md check policy and do not claim any command passed unless it was run.

## Exact manual test steps expected after implementation

1. Configure the listed Cloudflare preview variables/secrets without using production credentials.
2. Run the vinext development server and open the home page, /properties, a published property detail URL, /login, and /api/health.
3. Confirm an unauthenticated request to a protected account route redirects/denies access and that sign-in/session cookies work over HTTPS in a preview deployment.
4. In a preview deployment, exercise a non-payment Server Action, a signed QStash test request, and a mocked payment callback/query flow; do not send real M-Pesa requests.
5. Upload/list a test image and verification document in non-production storage; verify public/private access remains separated and image variants render.
6. Confirm cache invalidation after editing a public test listing, and confirm authenticated pages never return another user's cached content.
7. Before final production cutover, set all required production secrets, verify /api/health, configure callback/email/storage origins, then explicitly approve deploying the Worker and binding apex/www custom domains. Keep Vercel available for rollback until production smoke checks pass.
