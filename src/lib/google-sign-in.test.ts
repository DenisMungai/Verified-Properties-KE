import { describe, expect, it } from "vitest";
import { GOOGLE_ERROR_MESSAGES, googleCallbackUrls, googleErrorMessage, listerOnboardingPath } from "./google-sign-in";

describe("googleCallbackUrls", () => {
  it("sends everyone to the default page when there is no destination", () => {
    expect(googleCallbackUrls({ next: undefined, intent: "find" })).toEqual({
      callbackURL: "/account",
      newUserCallbackURL: "/account",
      errorCallbackURL: "/sign-in",
    });
  });

  it("sends a new lister to onboarding, carrying the destination", () => {
    expect(googleCallbackUrls({ next: "/agencies/join?code=abc", intent: "list" })).toEqual({
      callbackURL: "/agencies/join?code=abc",
      newUserCallbackURL: "/account/onboarding?next=%2Fagencies%2Fjoin%3Fcode%3Dabc",
      errorCallbackURL: "/sign-in?next=%2Fagencies%2Fjoin%3Fcode%3Dabc",
    });
  });

  it("refuses off-site destinations", () => {
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example"]) {
      const urls = googleCallbackUrls({ next, intent: "list" });
      expect(urls.callbackURL).toBe("/account");
      expect(urls.newUserCallbackURL).toBe("/account/onboarding");
      expect(urls.errorCallbackURL).toBe("/sign-in");
    }
  });
});

describe("listerOnboardingPath", () => {
  it("omits next for the default destination", () => {
    expect(listerOnboardingPath("/account")).toBe("/account/onboarding");
  });
});

describe("googleErrorMessage", () => {
  it("maps the known codes and hides everything else behind one message", () => {
    expect(googleErrorMessage(undefined)).toBeUndefined();
    expect(googleErrorMessage("account_not_linked")).toBe(GOOGLE_ERROR_MESSAGES.accountExists);
    expect(googleErrorMessage("access_denied")).toBe(GOOGLE_ERROR_MESSAGES.cancelled);
    expect(googleErrorMessage("<script>alert(1)</script>")).toBe(GOOGLE_ERROR_MESSAGES.failed);
  });
});
