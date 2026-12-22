/**
 * The one place that decides which header carries the real client IP.
 *
 * Both hosts put the caller's address in a different header, and each strips only its own:
 *
 * | Runtime            | Trustworthy          | Caller can forge                     |
 * |--------------------|----------------------|--------------------------------------|
 * | Cloudflare Workers | `cf-connecting-ip`   | `x-real-ip`, `x-forwarded-for`*      |
 * | Vercel (Node)      | `x-real-ip`, `x-forwarded-for` | `cf-connecting-ip`         |
 *
 * *Cloudflare appends the real address to whatever `x-forwarded-for` the caller sent, so its first
 * entry is caller-controlled, and it passes `x-real-ip` through untouched.
 *
 * Which header to trust therefore follows from the RUNTIME, never from which headers happen to be
 * present. Picking `cf-connecting-ip` just because it is there would be a hole on Vercel, whose
 * deployment stays publicly reachable at its *.vercel.app host as the rollback path: a request sent
 * straight to it carrying `cf-connecting-ip: 196.201.214.200` would otherwise satisfy the Safaricom
 * allowlist on the payment callbacks.
 *
 * The runtime is read from `navigator.userAgent`, which the Workers runtime sets itself and no
 * request can change. It is preferred to an environment variable because a variable someone forgets
 * to set on the Worker would silently fall back to the forgeable headers.
 */

/** True inside the Cloudflare Workers runtime (including `vite dev`/`start:vinext` under workerd). */
export function isCloudflareWorkers(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

/**
 * The client IP, or null when this runtime's trusted header is absent. On Workers that means
 * failing closed rather than reading a header the caller could have written.
 */
export function clientIpFrom(headers: Headers): string | null {
  if (isCloudflareWorkers()) {
    return headers.get("cf-connecting-ip")?.trim() || null;
  }
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}
