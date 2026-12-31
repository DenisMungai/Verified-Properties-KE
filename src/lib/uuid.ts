/** A canonical UUID, any version, either case. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether `value` is a UUID. Checked before a query so a malformed id reads as "not found" instead
 * of a Postgres cast error, and before an id goes into a storage key.
 */
export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}
