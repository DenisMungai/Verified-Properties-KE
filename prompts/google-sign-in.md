# Google sign-in

## Goal

Let people sign up and log in with their Google account, alongside the existing email and
password. The "Continue with Google" button sits on `/sign-in` and `/sign-up`. A new Google user gets
the same account, roles and onboarding as an email sign-up. Existing email/password accounts stay safe
from being taken over through Google. The button is hidden until Google credentials are configured.

Scope is sign-in only: no Google API access beyond `openid email profile`, no Google profile photo,
and no "connect Google" button in settings.

## References read

- `AGENTS.md`: sections 1, 2, 5, 8 and 9. Auth rules: every sign-in goes through a rate-limited
  Server Action calling `getAuth().api.*`, `/api/auth` exports GET only, and the session is read only
  through `src/lib/session.ts`.
- `docs/implementation-plan-v2.md` §15, Authentication checklist. It does not mention social
  sign-in, so this is an addition, not a plan change.
- Better Auth 1.7.14 source in `node_modules/better-auth/dist`:
  - `api/routes/sign-in.mjs`: `signInSocial` body has `provider`, `callbackURL`,
    `newUserCallbackURL`, `errorCallbackURL` and `disableRedirect`, and it returns `{ url, redirect }`.
  - `api/routes/callback.mjs`: `GET /callback/:id`. On error it redirects to `errorCallbackURL`
    with `?error=<code>`. A refused link gives `error=account_not_linked`.
  - `oauth2/link-account.mjs`: implicit linking by email needs a trusted provider or a verified
    provider email. It also needs `requireLocalEmailVerified` (default **true**), which means the
    existing local account's email is verified.
  - `oauth2/utils.mjs`: `account.encryptOAuthTokens` encrypts stored access and refresh tokens.

## Existing code inspected

- `src/lib/auth-config.ts`: `createAuth()` with `emailAndPassword`, `emailVerification`,
  `databaseHooks.user.create.after` (grants `SIGN_UP_ROLE`), cookie prefix `vpk`, `sameSite: lax`,
  `trustedOrigins` = app origin, and `DISABLED_HTTP_PATHS`.
- `src/lib/auth.ts`: `getAuth()` builds the instance lazily with `nextCookies()`.
- `src/app/api/auth/[...all]/route.ts`: GET only. That already serves `GET /api/auth/callback/google`.
- `src/app/(auth)/actions.ts`: `signInAction` and `signUpAction` (intent `list` goes to
  `/account/onboarding?next=…`), `limited()`, `safeNextPath`, and `apiErrorCode`.
- `src/components/auth/SignInForm.tsx` and `SignUpForm.tsx`: `useActionState` forms with
  `noValidate`, and a Terms/Privacy line on sign-up.
- `src/app/(auth)/sign-in/page.tsx` and `sign-up/page.tsx`: the loader sits in `<Suspense>` and
  redirects signed-in users.
- `src/app/account/actions.ts` `changePasswordAction` and `src/components/account/SettingsForms.tsx`:
  the password change needs the current password.
- `src/lib/rate-limit.ts` `POLICIES`, `src/lib/env.ts`, and `.env.example`.
- `src/db/schema.ts` `accounts`: it already has `providerId`, `accountId`, the token columns, `scope`
  and `password`, so **no migration is needed**.
- `src/proxy.ts` matches only `/account` and `/admin`. No CSP header is set anywhere, so the
  redirect to `accounts.google.com` needs no policy change.

## Decisions and assumptions

1. **Linking to an existing account follows Better Auth's safe default.** Suppose someone already
   has an email/password account and then signs in with Google under the same address:
   - If that account's email **is verified**, Google is linked to it and they are signed in.
   - If it **is not verified**, linking is refused (`account_not_linked`). `/sign-in` then says:
     "An account with this email already exists. Log in with your password."
   
   This blocks pre-account takeover. Without it, someone could register a password account under
   another person's Gmail address, wait for that person to use Google, and end up sharing the
   account. The catch: production sends no email (Resend skipped), so almost every existing
   password account is unverified and cannot add Google. Those users keep logging in with their
   password. `requireLocalEmailVerified` is left at its default; we do not set it to `false`.
2. **Google-created users have a verified email** (`emailVerified = true` from Google). That also
   lets them match agency invites, which need a verified address.
3. **Roles:** the existing `databaseHooks.user.create.after` grants `buyer_tenant` to every new
   user, including Google ones. No role ever comes from Google.
4. **Intent on sign-up:** the Google button on `/sign-up` sends the selected intent. New users with
   `list` land on `/account/onboarding?next=…` through `newUserCallbackURL`. Returning users go to
   `next` through `callbackURL`. On `/sign-in`, new and returning users both go to `next`.
5. **No profile photo:** `mapProfileToUser` drops `picture`, so `users.image` stays null and avatars
   keep coming only from our own uploads. This also means no third-party image host.
6. **Tokens:** scopes stay at the default `openid email profile`. `account.encryptOAuthTokens: true`
   is set so Google tokens are encrypted at rest with `BETTER_AUTH_SECRET`.
7. **Settings:** if a user has no `credential` account (Google only), the Password card shows "You
   sign in with Google. This account has no password." in place of the change-password form, which
   would otherwise fail. Setting a first password is out of scope.
8. **Off unless configured:** the provider is registered and the button shown only when both
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Production keeps working unchanged until the
   secrets are added.
9. The Google sign-up path does not count against the 5-per-hour `signUpPerIp` limit, because
   Better Auth creates the user in the callback. It has its own start limit (below). I accept this:
   making a Google account costs more than typing an email.

## Files likely to change

- `src/lib/env.ts`: optional `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- `src/lib/auth-config.ts`: optional `google` in `CreateAuthOptions`; `socialProviders.google` when
  given (`prompt: "select_account"`, `mapProfileToUser` without image);
  `account.encryptOAuthTokens: true`.
- `src/lib/auth.ts`: passes the Google credentials from env; adds `isGoogleSignInEnabled()`.
- `src/lib/auth/google.ts` (new, pure): builds the callback URLs from `next` and intent, and maps
  error codes to messages.
- `src/lib/rate-limit.ts`: `oauthStartPerIp` policy (20 per 15 minutes).
- `src/app/(auth)/actions.ts`: `googleSignInAction(formData)`.
- `src/components/auth/GoogleButton.tsx` (new) and `src/components/auth/AuthDivider.tsx` (new, unless
  an equivalent exists).
- `SignInForm.tsx` and `SignUpForm.tsx`, plus their pages: `googleEnabled` and `error` props.
- `src/db/queries/accounts.ts` (new, or an existing auth queries file): `hasPasswordLogin(userId)`.
- `src/app/account/settings/…` and `SettingsForms.tsx`: the Google-only Password card.
- `.env.example` and `docs/OPERATIONS.md`: the new secrets, the Google Cloud setup, and a rotation row.
- Tests: `src/lib/auth/google.test.ts`, plus an integration case for `hasPasswordLogin`.

## Implementation requirements

1. **Env:** `GOOGLE_CLIENT_ID: z.string().min(1).optional()` and the same for the secret.
   `isGoogleSignInEnabled()` returns true only when both are set. Both are server-only; nothing gets a
   `NEXT_PUBLIC_` name.
2. **`createAuth`:** when `google` is passed, add
   `socialProviders: { google: { clientId, clientSecret, prompt: "select_account", mapProfileToUser: (p) => ({ image: undefined }) } }`.
   Confirm the exact `mapProfileToUser` shape in the installed types. Leave `account.accountLinking`
   unset (defaults) and add a comment pointing to decision 1. Add `account: { encryptOAuthTokens: true }`.
   The integration-test `createAuth` calls keep working without `google`.
3. **`googleSignInAction(formData)`** (Server Action):
   - Zod-parse `next` (through `safeNextPath`) and `intent` (`"find" | "list"`, default `find`).
     If Google is not enabled, return a generic error.
   - Rate limit with `oauthStartPerIp` keyed by `clientIp()`. Use the same `limited()` handling, with
     `UNAVAILABLE` when the limiter is down.
   - `getAuth().api.signInSocial({ body: { provider: "google", callbackURL: next, newUserCallbackURL, errorCallbackURL, disableRedirect: true }, headers: await headers() })`.
     `nextCookies()` sets the state/PKCE cookie. Then `redirect(url)`.
   - `errorCallbackURL` is `/sign-in` with `next` carried, even when the user started on sign-up, so
     there is one place that shows errors.
   - Errors are logged as code or name only: no email and no token.
4. **Error display:** `/sign-in` reads `error` from the search params (`single()`) and maps it:
   `account_not_linked` → "An account with this email already exists. Log in with your password.";
   `access_denied` → "Google sign-in was cancelled."; anything else → "Google sign-in didn't
   complete. Try again, or use your email and password." Never echo the raw `error` or
   `error_description` text.
5. **Forms:** the Google button is a submit button in the **same form**, placed **after** the main
   submit, with `formAction={googleSignInAction}`. Enter in a field still submits the email form
   (first submit button in tree order), and the sign-up intent selection is sent with the Google
   click. The order is: fields → main button → "or" divider → Google button → footer link.
   `googleEnabled=false` renders neither the divider nor the button.
6. **Settings:** `hasPasswordLogin(userId)` checks for an `accounts` row with
   `provider_id = 'credential'`, scoped to the session user. The settings page reads it on the
   server inside the existing `<Suspense>`.
7. Before the UI work: run `ui-consistency:finding-patterns` over the auth forms and settings cards,
   then `implementing` and `verifying`.

## UI

- **Google button** (Google's sign-in branding guidelines, light theme): full width, `h-control-lg`
  (48px), `rounded-lg`, `bg-white`, `border border-line-strong`, `text-small font-medium text-ink`,
  `gap-3`. It shows the official four-colour "G" mark as an inline SVG at 18px, `aria-hidden`, and
  the label "Continue with Google". Hover is `bg-mint-50`. Focus uses the existing focus ring. No
  shadow. While pending it is disabled and shows the existing button spinner. Use the `Button`
  variant if one fits (an outline or secondary variant); otherwise add a `google` variant to the base
  kit rather than writing one-off classes.
- **Divider:** `flex items-center gap-3`, with 1px `border-line` rules on both sides and "or" in
  `text-micro text-slate-600` between them.
- **Sign-in page:** under the Google button, add `text-micro text-slate-600`: "By continuing with
  Google you agree to our Terms and Privacy notice." Use the same link styles as on sign-up, because
  a first Google sign-in creates an account. Sign-up keeps its existing Terms line.
- **Errors:** shown through the existing `FormAlert` at the top of the sign-in form.
- **Settings Password card**, Google-only: one `text-body text-ink` line and no form. Same card
  padding as now.
- **Phones (< 640px):** the same stack. The button text stays on one line at 390px.
- Only the six type tokens; no `text-base` or larger. No new colours.

## Security requirements

- State, PKCE and nonce are handled by Better Auth. The callback is GET only through the existing
  handler. Do not add POST to `/api/auth`.
- No role, verification flag or `emailVerified` comes from user input. Linking stays under the
  `requireLocalEmailVerified` default (decision 1).
- `next` always goes through `safeNextPath`, so there are no open redirects. `trustedOrigins` is
  unchanged.
- The client secret is server-only, never logged, and set as a Worker secret, not a plain var.
  OAuth tokens are encrypted at rest.
- Rate limit on the Google start action. The limiter failing closed means "temporarily unavailable".
- Logs contain no email, Google id or token.

## Acceptance criteria

1. With no Google env vars, `/sign-in` and `/sign-up` look exactly as today, and
   `googleSignInAction` refuses.
2. With the env vars set, both pages show the divider and the button. Enter in the password field
   still submits email sign-in.
3. A new Google user on `/sign-up` with "List a property" lands on `/account/onboarding`, and with
   "Find a home" lands on `next`. The user has `buyer_tenant`, `emailVerified = true` and
   `image = null`.
4. A returning Google user is signed in and sent to `next`.
5. Google sign-in for an email that has an **unverified** password account does not sign in. It
   lands on `/sign-in` with the "already exists" message, and no `google` account row is created.
6. With a **verified** password account, Google links and signs in. The password still works.
7. Cancelling at Google shows "cancelled". An unknown error shows the generic message, never raw text.
8. A Google-only user sees the no-password note in settings, with no change-password form.
9. More than 20 starts in 15 minutes from one IP is refused with the usual too-many-attempts message.
10. Typecheck, lint, unit tests, integration tests and build all pass.

## Checks to run

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run test:integration` (dev project `test` branch; it does not need the production reset)
- `npm run build`

## Manual test steps (after implementation)

**One-time setup (owner), Google Cloud Console:**
1. APIs & Services → OAuth consent screen. Choose External, app name "VerifiedPropertiesKE", the
   support email, the authorised domain `verifiedproperties.co.ke`, and scopes `openid`, `email`,
   `profile`. Leave it in **Testing** and add your own Google address as a test user. Publish it to
   **In production** once it works; these basic scopes need no Google review.
2. Credentials → Create credentials → OAuth client ID → Web application.
   - Authorised JavaScript origins: `http://localhost:3000` and
     `https://verifiedproperties.co.ke`.
   - Authorised redirect URIs: `http://localhost:3000/api/auth/callback/google` and
     `https://verifiedproperties.co.ke/api/auth/callback/google`.
3. Put the client ID and secret in `.env.local` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

**Local (works now, on the dev Neon project):**
1. `npm run dev`, open `http://localhost:3000/sign-up`, choose "List a property", and click
   "Continue with Google". Pick your account. You land on `/account/onboarding` and are signed in.
2. Sign out, go to `/sign-in`, and continue with Google. You are signed in straight away.
3. `/account/settings`: the Password card says you sign in with Google.
4. Sign out. Sign up with email and password using a **different** Gmail address you own (its email
   stays unverified because dev mail goes to the console). Then continue with Google as that
   address. You land on `/sign-in` with "An account with this email already exists. Log in with your
   password."
5. Start Google sign-in and press Cancel on Google's screen. You see "Google sign-in was cancelled."
6. Remove the two env vars and restart. The button is gone.

**Production (after 2027-01-01, when Neon is back):**
1. `npx wrangler secret put GOOGLE_CLIENT_ID` and `npx wrangler secret put GOOGLE_CLIENT_SECRET`,
   then `npm run deploy:vinext`.
2. Repeat local steps 1–3 on `https://verifiedproperties.co.ke`. Watch `npx wrangler tail
   verified-properties-ke` for `[auth]` errors.
