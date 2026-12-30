import { DEFAULT_SIGNED_IN_PATH, safeNextPath, signInPath } from "@/lib/safe-redirect";

export type SignUpIntent = "find" | "list";

/** Where a new lister goes after sign-up: onboarding, then back to where they came from. */
export function listerOnboardingPath(next: string): string {
  return next === DEFAULT_SIGNED_IN_PATH ? "/account/onboarding" : `/account/onboarding?next=${encodeURIComponent(next)}`;
}

export interface GoogleCallbackUrls {
  /** A returning user lands here. */
  callbackURL: string;
  /** A user created by this sign-in lands here. */
  newUserCallbackURL: string;
  /** Better Auth appends `?error=<code>`; every Google error is shown on /sign-in. */
  errorCallbackURL: string;
}

/** Callback URLs for `signInSocial`, all same-origin relative paths. */
export function googleCallbackUrls({ next, intent }: { next?: unknown; intent: SignUpIntent }): GoogleCallbackUrls {
  const safeNext = safeNextPath(next);
  return {
    callbackURL: safeNext,
    newUserCallbackURL: intent === "list" ? listerOnboardingPath(safeNext) : safeNext,
    errorCallbackURL: signInPath(safeNext),
  };
}

export const GOOGLE_ERROR_MESSAGES = {
  accountExists: "An account with this email already exists. Log in with your password.",
  cancelled: "Google sign-in was cancelled.",
  failed: "Google sign-in didn't complete. Try again, or use your email and password.",
} as const;

/**
 * The message for an `error` code Better Auth put on the /sign-in URL. The raw code and any
 * `error_description` are never shown: both come from the URL and could be anything.
 */
export function googleErrorMessage(code: string | undefined): string | undefined {
  if (!code) return undefined;
  if (code === "account_not_linked") return GOOGLE_ERROR_MESSAGES.accountExists;
  if (code === "access_denied") return GOOGLE_ERROR_MESSAGES.cancelled;
  return GOOGLE_ERROR_MESSAGES.failed;
}
