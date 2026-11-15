# Remove email verification on sign-up and other user-facing friction

## Goal

New users should be able to sign up and immediately use the whole application — no
"check your email" wall, no verified-email gates on everyday features. Email
verification becomes a silent background concern (deliverability and invite safety),
never a barrier between a user and the product.

## References read

- `AGENTS.md` (workflow, section 6 business rules, section 8 security)
- `src/lib/auth-config.ts`, `src/app/(auth)/actions.ts`, `src/lib/session.ts`
- `src/lib/validation/auth.ts`, `src/components/auth/SignUpForm.tsx`
- `src/app/(auth)/check-email/page.tsx`
- Grep of every `emailVerified` consumer in `src/`

## Existing code inspected

- `createAuth` sets `requireEmailVerification: true`, `autoSignIn: false`,
  `sendOnSignUp/sendOnSignIn: true` ([auth-config.ts:65-85](src/lib/auth-config.ts#L65-L85)).
- `signUpAction` always redirects to `/check-email`; `signInAction` has an
  `EMAIL_NOT_VERIFIED` branch ([actions.ts](src/app/(auth)/actions.ts)).
- `requireUser` redirects signed-in-but-unverified users back to sign-in
  ([session.ts:41-45](src/lib/session.ts#L41-L45)).
- Roughly ten call sites gate features on `user.emailVerified`:
  `SiteHeader`, `SiteFooter`, `components/search/card-data.ts`,
  `app/properties/[slug]/page.tsx`, `app/properties/actions.ts`,
  `app/account/messages/actions.ts`, `app/api/messages/status/route.ts`,
  `app/agencies/[slug]/page.tsx`, `app/privacy/request/page.tsx`,
  `app/pricing/page.tsx`, `components/verification/PublicOffer.tsx`.
- `route-guards.test.ts:173` enforces the old `emailVerified` guard pattern;
  `session.test.ts` and `auth.integration.test.ts` test the old behaviour.
- The sign-up form already preselects intent "find"; no extra form friction there.

## Decisions and assumptions

1. **Verification emails keep sending on sign-up (`sendOnSignUp: true`), but nothing
   blocks on them.** `emailVerified` stays in the schema and session shape because
   three non-UI consumers still need it (see 3).
2. **Sign-up signs the user straight in** (`autoSignIn: true`) and lands them where
   they were going: intent `list` → `/account/onboarding` (preserving `next`),
   otherwise → `next`. `/check-email` page, `resendVerificationAction`, and the
   resend form kind are deleted as dead flow (the one background email still carries
   a working verification link; `autoSignInAfterVerification` stays).
3. **Keep verified-email requirements that are not user-facing friction:**
   - message/digest email sends (`lib/notifications/*`, `db/queries/message-alerts.ts`,
     `review-digest.ts`) — deliverability and spam protection, invisible to the user;
   - agency invite matching (`db/queries/agency-invites.ts`) — stops claiming an
     invite sent to an email you don't own;
   - `lib/admin-grant.ts` and `lib/verification/document-view.ts` (admin doc access)
     — operator/admin security.
4. **Duplicate-email sign-up:** with `requireEmailVerification` off, Better Auth
   returns `USER_ALREADY_EXISTS` instead of a silent generic success. Surface it as a
   friendly form error ("An account with this email already exists — log in instead.")
   rather than keeping the enumeration-safe generic success. This is a deliberate
   trade: clarity over enumeration resistance, matching mainstream consumer sites;
   sign-up stays rate-limited per IP.
5. **Password minimum drops from 10 to 8** (`PASSWORD_MIN = 8`), the common consumer
   floor. Existing passwords are unaffected (presence-only check). Max stays 128.
6. Business rules in AGENTS.md §6 that mention "verified email" for contact
   visibility are superseded by this instruction: contacts of non-verified listers
   now show to any signed-in visitor.
7. No schema change; no migration.

## Files likely to change

- `src/lib/auth-config.ts` — `requireEmailVerification: false`, `autoSignIn: true`,
  drop `sendOnSignIn`
- `src/app/(auth)/actions.ts` — sign-up redirect + `USER_ALREADY_EXISTS` handling;
  remove `EMAIL_NOT_VERIFIED` branch and `resendVerificationAction`
- `src/app/(auth)/check-email/page.tsx` — delete
- `src/components/auth/EmailOnlyForm.tsx` — drop the `resend-verification` kind
  (keep forgot-password use)
- `src/lib/session.ts` — `requireUser` checks session only
- `src/lib/validation/auth.ts` — `PASSWORD_MIN = 8`
- The ten `emailVerified` UI/action gates listed above — gate on signed-in only
  (`user` instead of `user?.emailVerified ? user : null`, `Boolean(user)` etc.);
  update stale comments
- Tests: `src/lib/session.test.ts`, `src/app/route-guards.test.ts`,
  `src/lib/auth.integration.test.ts`, any test asserting the `/check-email` redirect
  or verified-gated contact/messaging behaviour

## Implementation requirements

- Sign-up → session cookie set → redirect to destination; no interstitial.
- Sign-in never mentions email confirmation.
- `requireUser(next)` redirects only when there is no session.
- Header/footer account navigation shows for any signed-in user.
- Contact buttons, message composer, message status API, agency office contacts,
  privacy request form, and pricing/verification CTAs gate on signed-in only.
- Keep every verified-email check listed in decision 3 untouched, including their
  tests.
- Update `route-guards.test.ts` so the guard it enforces matches the new pattern
  (signed-in, not emailVerified).

## Security requirements

- No change to role granting (server-side allowlist), rate limits, cookie settings,
  reset flow, or admin 404 behaviour.
- Verification documents and admin routes stay admin-gated.
- Messaging remains signed-in only (rate limits unchanged) — not anonymous.
- No secrets or personal data in logs; email still masked.

## Acceptance criteria

- Creating an account lands the user signed in on their destination
  (onboarding for listers) with no email step; a verification email still arrives.
- A signed-in user with `email_verified = false` can browse, see contacts, message
  listers, manage listings, and use every account page.
- Signing up with an existing email shows the "already exists" message.
- 8-character passwords are accepted on sign-up and reset.
- Agency invites still require a verified matching email; message email alerts still
  skip unverified recipients.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run test:integration` (auth + agencies + notifications suites)
- `npm run build` (auth config and routes change)

## Manual test steps

1. `npm run dev`; sign up with a fresh email and intent "Find a property" →
   you land signed in (header shows account menu); dev-email log in the terminal
   shows the verification email was still sent.
2. Sign up with intent "List property" → you land on `/account/onboarding`.
3. Without clicking the verification link, open a listing → contact buttons show;
   send a message → it sends.
4. Sign up again with the same email → form shows "already exists — log in instead."
5. Sign out, sign in with the new account → straight in, no confirmation prompt.
6. Reset password with an 8-character password → accepted.
