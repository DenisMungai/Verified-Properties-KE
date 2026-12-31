import { describe, expect, it } from "vitest";
import { PAYMENT_METHODS, PAYMENT_STATUSES, PLAN_KINDS, SUBSCRIPTION_STATUSES } from "@/lib/billing/constants";
import { LISTER_TYPES, ROLES } from "@/lib/roles";
import { appRole, listerType, paymentMethod, paymentStatus, planKind, subscriptionStatus } from "./schema";

/**
 * Client-safe code can't import the schema, so these lists repeat database enums. This test
 * fails when one side changes without the other.
 */
describe("lib constants mirror the database enums", () => {
  it.each([
    ["payment_method", paymentMethod.enumValues, PAYMENT_METHODS],
    ["payment_status", paymentStatus.enumValues, PAYMENT_STATUSES],
    ["plan_kind", planKind.enumValues, PLAN_KINDS],
    ["subscription_status", subscriptionStatus.enumValues, SUBSCRIPTION_STATUSES],
    ["app_role", appRole.enumValues, ROLES],
    ["lister_type", listerType.enumValues, LISTER_TYPES],
  ])("%s", (_name, dbValues, libValues) => {
    expect([...libValues].sort()).toEqual([...dbValues].sort());
  });
});
