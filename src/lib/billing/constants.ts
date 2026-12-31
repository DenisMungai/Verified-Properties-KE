/**
 * Billing constants (plan v2.0 §4, §16). The database view `verified_listers_now` encodes the
 * same "paid up or in grace" rule in SQL; keep the two in step.
 */

/** A billing period runs 30 days from the confirmed payment. */
export const BILLING_PERIOD_DAYS = 30;

/** After a period ends, listings and the badge stay up for 3 more days. */
export const GRACE_DAYS = 3;

/** A second checkout for the same invoice is refused for this long; so is cancelling it. */
export const IN_FLIGHT_SECONDS = 90;

/** A pending card checkout blocks cancelling its invoice for this long (the lister may still pay). */
export const CARD_CANCEL_BLOCK_MINUTES = 15;

/** Listing statuses that use a slot in the plan's active-listing limit. */
export const ACTIVE_LISTING_STATUSES = ["published", "pending_review"] as const;

/**
 * How a payment was made; matches the `payment_method` enum. Only `card` (Paystack checkout, M-Pesa
 * or card) and `manual` (recorded by an admin) are written now. `stk_push` and `c2b_paybill` are
 * Daraja rows from before 2026-12-24, still shown in history.
 */
export const PAYMENT_METHODS = ["stk_push", "c2b_paybill", "manual", "card"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Every `payments.status` value; matches the `payment_status` enum. `refunded` and `credited` are admin resolutions (prompt S10). */
export const PAYMENT_STATUSES = ["pending", "confirmed", "failed", "cancelled", "flagged", "refunded", "credited"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PLAN_KINDS = ["listing", "verification"] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];

export const SUBSCRIPTION_STATUSES = [
  "pending",
  "active",
  "past_due",
  "paused",
  "cancelled",
  "expired",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** Statuses that can still be paid up or in grace; the period end decides which. */
export const PAID_SUBSCRIPTION_STATUSES = ["active", "past_due"] as const satisfies readonly SubscriptionStatus[];
