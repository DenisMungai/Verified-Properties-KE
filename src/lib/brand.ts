/** Single source for the product name, so a rename is a one-line change. */
export const BRAND = {
  name: "VerifiedPropertiesKE",
  /**
   * The public address users are given, without a scheme. The apex since the 2026-12-24 cutover;
   * the legal pages name it, so keep it the canonical host and not a deployment URL.
   */
  site: "verifiedproperties.co.ke",
  tagline: "Find. Buy. Rent. Invest.",
  description:
    "Find houses, apartments, land and commercial property across Kenya, listed by owners, agents and developers.",
} as const;
