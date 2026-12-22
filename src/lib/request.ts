import "server-only";
import { headers } from "next/headers";
import { clientIpFrom } from "@/lib/client-ip";

/**
 * Client IP behind Cloudflare or Vercel, used only as a (hashed) rate-limit key. The header to
 * trust depends on the runtime, never on which headers are present (see `@/lib/client-ip`), so a
 * visitor cannot spread their attempts over made-up addresses to escape a limit. Everyone without a
 * trustworthy address shares the "unknown" bucket.
 */
export async function clientIp(): Promise<string> {
  return clientIpFrom(await headers()) ?? "unknown";
}
