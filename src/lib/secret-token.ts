import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Comparing a secret path token (the ops health route). Constant-time, so the comparison cannot be
 * used to recover the token one character at a time; hashing first makes the two lengths equal,
 * which `timingSafeEqual` requires.
 */

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

export function tokenMatches(given: string, expected: string): boolean {
  return timingSafeEqual(digest(given), digest(expected));
}
