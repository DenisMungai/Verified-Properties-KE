# Docs: pushes to `main` deploy the Worker (Workers Builds)

## Goal

Bring the docs in line with how production deploys now work. On 2026-12-30 the Workers Builds
trigger for `verified-properties-ke` was fixed, so **a push to `main` builds and deploys the live
Worker**. The runbook and one prompt still say pushes reach only Vercel and that the live site
needs `npm run deploy:vinext` by hand. That is now wrong, and in one place dangerous: it tells a
reader they can hold a change back by not deploying, when pushing already ships it.

Docs only. No code, config or dependency changes.

## References read

- `AGENTS.md` sections 2, 3 and 9.
- `docs/OPERATIONS.md`: the intro, "Hosting: one Cloudflare origin", "Cutover, 2026-12-24",
  "Build, verify, cut over, and roll back", and "3. Roll back a bad deploy".
- `prompts/wake-gate-hour-slot.md`, manual test step 2.

## Existing state inspected (Cloudflare, 2026-12-30)

| Fact | Source |
| --- | --- |
| Trigger `52ee4329-f963-418d-a2ff-7e62bdb657d3` on repo `Verified-Properties-KE`, branch `main`, root `/`, created 2026-12-20 | Workers Builds API |
| It ran `npm install && npm run cf:build` and `npm run cf:deploy`. Neither script exists in `package.json` (they belonged to the OpenNext setup removed on 2026-12-23) | Build log of commit `89a69c27`: `npm error Missing script: "cf:build"` |
| 47 builds since 2026-12-20: 2 succeeded on 2026-12-20; every one of the 35 from 2026-12-22 to 2026-12-30 failed until the fix. Every deploy in that window was made by hand with `npm run deploy:vinext` | Workers Builds API |
| Now: build `npm run build:vinext`, deploy `npx vinext-cloudflare deploy --skip-build`, one build variable `NEXT_PUBLIC_SENTRY_DSN` (not secret; the only public value inlined into client code, per this runbook's "Required provider updates", step 2) | Trigger after the fix |
| The first build after the fix succeeded (build `d6b98bf5-260f-4147-ab5a-94b234fa341b`, version `456a78b5-8ba9-4ac8-b94c-3866b9ab3659`) and reported "No updated asset files to upload": it built the same client bundle as the manual deploy | Build log |
| The Vercel project still deploys on push and stays the emergency rollback target | `docs/OPERATIONS.md` intro, unchanged |

## Decisions and assumptions

1. **Add one section, edit three passages.** History in the runbook stays as it was: the cutover
   steps, the `fetch failed` note and the Google sign-in steps describe manual deploys that really
   happened and are still a valid way to deploy.
2. **Manual deploy stays documented as the fallback.** `npm run deploy:vinext` still works (it was
   used on 2026-12-30) and is the way out when a build fails.
3. **How to hold a change back.** With push-to-deploy, the only way to keep something off
   production is to keep it off `main`: a branch, merged when it may ship. The new section says so.
4. **Old prompts are records, not instructions.** Only `prompts/wake-gate-hour-slot.md` gets a
   note, because its step 2 is the one that would mislead someone acting on it. The note is
   appended and dated; the original text stays. Other prompts that say "push, then
   `npm run deploy:vinext`" are left alone: following them now deploys twice, which is harmless.

## Files likely to change

| File | Change |
| --- | --- |
| `docs/OPERATIONS.md` | Intro: a push to `main` deploys the Worker. New subsection "Deploys: Workers Builds (since 2026-12-30)" before "Cutover, 2026-12-24". "3. Roll back": the Through Git paragraph |
| `prompts/wake-gate-hour-slot.md` | A dated note under manual test step 2 |

## Implementation requirements

1. **Intro** (lines 5-10): keep the Vercel sentence and add that a push to `main` also builds and
   deploys the Worker through Workers Builds, pointing at the new section.
2. **New subsection**, containing:
   - the trigger: repo, branch, build command, deploy command, the one build variable and why it
     is the only one (server-side settings such as `NEXT_PUBLIC_APP_URL` are read at runtime from
     the Worker's variables, so the build does not need them);
   - what went wrong: the stale `cf:build` / `cf:deploy` commands, and the 35 failed builds from
     2026-12-22 to 2026-12-30, during which every deploy was manual;
   - where to see a build: Workers & Pages → `verified-properties-ke` → Deployments / Builds;
   - a failed build leaves the live version untouched; fix and push again, or deploy by hand with
     `npm run deploy:vinext`;
   - holding a change back means keeping it off `main` (decision 3);
   - if a new public setting is ever inlined into client code, add it as a build variable on the
     trigger as well as in `.env`, or automatic builds will ship without it.
3. **Roll back, Through Git:** `git revert <bad commit>` on `main` and push; Workers Builds
   redeploys the Worker (and Vercel redeploys its copy). If the build fails, deploy by hand with
   `npm run deploy:vinext`.
4. **wake-gate-hour-slot.md:** below step 2, a note dated 2026-12-30 saying pushes to `main` now
   deploy the Worker (see the runbook section), so the "only after 2027-01-01" hold cannot be kept
   by not deploying; and that this change was already live, deployed by hand on 2026-12-30 before
   the trigger was fixed.
5. No other file changes. Plain sentences, the runbook's existing tone and formatting.

## Security requirements

- The DSN may be named but its value is not written into the docs. No token, secret or account
  credential appears.

## Acceptance criteria

1. No passage in `docs/OPERATIONS.md` says or implies that a push to `main` leaves the live Worker
   unchanged.
2. The new section states both commands and the build variable exactly as the trigger has them.
3. The manual deploy is still documented as a fallback.
4. `prompts/wake-gate-hour-slot.md` keeps its original text and gains the dated note.
5. Only those two files change.

## Checks to run

Docs only, so the code checks cannot be affected. Run `npm run lint` once anyway, because ESLint
runs over the whole repository; `typecheck`, `test` and `build` are not needed.

## Exact manual test steps (after implementation)

1. Read the new section in `docs/OPERATIONS.md` and compare it with Workers & Pages →
   `verified-properties-ke` → Settings → Builds: the commands and the variable name match.
2. Push any commit to `main` and watch the Builds tab. The build succeeds, a new version deploys,
   and `curl -sI https://verifiedproperties.co.ke | grep -i x-vinext-build-id` shows a new build id.
