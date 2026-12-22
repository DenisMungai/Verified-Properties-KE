import { afterEach, describe, expect, it, vi } from "vitest";
import { clientIpFrom, isCloudflareWorkers } from "./client-ip";

/**
 * The trusted header follows the runtime, not the request. Each test pins one runtime by setting
 * `navigator.userAgent` to what that runtime reports.
 */
function runAs(userAgent: string | undefined) {
  if (userAgent === undefined) {
    vi.stubGlobal("navigator", undefined);
    return;
  }
  vi.stubGlobal("navigator", { userAgent });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isCloudflareWorkers", () => {
  it("is true only inside the Workers runtime", () => {
    runAs("Cloudflare-Workers");
    expect(isCloudflareWorkers()).toBe(true);
    runAs("Mozilla/5.0");
    expect(isCloudflareWorkers()).toBe(false);
    runAs(undefined);
    expect(isCloudflareWorkers()).toBe(false);
  });
});

describe("clientIpFrom on Cloudflare", () => {
  const SPOOFED = {
    "x-real-ip": "196.201.214.200",
    "x-forwarded-for": "196.201.214.200, 203.0.113.9",
  };

  it("reads cf-connecting-ip and ignores the headers a caller can write", () => {
    runAs("Cloudflare-Workers");
    expect(clientIpFrom(new Headers({ ...SPOOFED, "cf-connecting-ip": "203.0.113.9" }))).toBe("203.0.113.9");
  });

  it("fails closed when cf-connecting-ip is missing", () => {
    // Falling back to x-forwarded-for here is exactly the bypass to avoid: Cloudflare appends the
    // real address to whatever the caller sent, so its first entry is caller-controlled.
    runAs("Cloudflare-Workers");
    expect(clientIpFrom(new Headers(SPOOFED))).toBeNull();
    expect(clientIpFrom(new Headers())).toBeNull();
  });
});

describe("clientIpFrom off Cloudflare", () => {
  it("prefers x-real-ip, then the first x-forwarded-for entry", () => {
    runAs("Mozilla/5.0");
    expect(clientIpFrom(new Headers({ "x-real-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8" }))).toBe("1.2.3.4");
    expect(clientIpFrom(new Headers({ "x-forwarded-for": "5.6.7.8, 9.9.9.9" }))).toBe("5.6.7.8");
    expect(clientIpFrom(new Headers())).toBeNull();
  });

  it("never trusts cf-connecting-ip", () => {
    runAs("Mozilla/5.0");
    expect(clientIpFrom(new Headers({ "cf-connecting-ip": "196.201.214.200" }))).toBeNull();
    expect(
      clientIpFrom(new Headers({ "cf-connecting-ip": "196.201.214.200", "x-real-ip": "203.0.113.9" })),
    ).toBe("203.0.113.9");
  });
});
