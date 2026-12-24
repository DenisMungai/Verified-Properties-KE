import { clientIpFrom } from "@/lib/client-ip";

/**
 * IP allowlisting for payment webhooks. A gateway's webhook is accepted only from an allowed
 * address where the list is enforced; it is never enough on its own, since the signature over the
 * raw body and exact invoice matching still decide.
 */

export interface Cidr {
  base: number;
  mask: number;
}

function ipv4ToInt(ip: string): number | null {
  const octets = ip.split(".");
  if (octets.length !== 4) return null;
  let value = 0;
  for (const octet of octets) {
    if (!/^\d{1,3}$/.test(octet)) return null;
    const n = Number(octet);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

/** Plain IPv4, or the IPv4 inside an IPv4-mapped IPv6 address (::ffff:1.2.3.4). */
export function normalizeIp(ip: string): string | null {
  const trimmed = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(trimmed);
  const candidate = mapped ? mapped[1] : trimmed;
  return ipv4ToInt(candidate) === null ? null : candidate;
}

/** "a/b, c/d" -> CIDRs. A bare address means /32. Throws on anything malformed, naming `source`. */
export function parseCidrs(list: string, source = "PAYSTACK_WEBHOOK_ALLOWED_IPS"): Cidr[] {
  return list
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [ip, bitsText = "32"] = entry.split("/");
      const base = ipv4ToInt(ip);
      const bits = Number(bitsText);
      if (base === null || !/^\d{1,2}$/.test(bitsText) || bits > 32) {
        throw new Error(`Invalid CIDR in ${source}: ${entry}`);
      }
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      return { base: (base & mask) >>> 0, mask };
    });
}

export function ipAllowed(ip: string | null, cidrs: readonly Cidr[]): boolean {
  const normalized = ip ? normalizeIp(ip) : null;
  if (!normalized) return false;
  const value = ipv4ToInt(normalized)!;
  return cidrs.some(({ base, mask }) => ((value & mask) >>> 0) === base);
}

/**
 * The client IP this callback really came from, for the Safaricom allowlist. The header to trust
 * depends on the runtime, never on which headers are present: see `@/lib/client-ip`. Null means no
 * trustworthy address, and `ipAllowed(null, …)` is false, so the callback fails closed.
 */
export function requestIp(headers: Headers): string | null {
  return clientIpFrom(headers);
}
