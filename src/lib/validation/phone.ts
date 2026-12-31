import { z } from "zod";
import { normalizeKenyanPhone } from "@/lib/kenya";

/**
 * Kenyan phone fields, stored as E.164 (07xx, 01xx and +254 all accepted). Every form that takes
 * a phone builds it from here, so the accepted formats are the same everywhere.
 */

/** Contact numbers a buyer or admin types (inquiries, recorded payments). */
export const PHONE_ERROR = "Enter a Kenyan number, e.g. 0712 345 678.";
/** Numbers a lister publishes (profile, agency office). */
export const MOBILE_ERROR = "Enter a Kenyan mobile number, for example 0712 345 678.";

function toE164(invalid: string) {
  return (value: string, ctx: z.RefinementCtx): string => {
    const normalized = normalizeKenyanPhone(value);
    if (!normalized) {
      ctx.addIssue({ code: "custom", message: invalid });
      return z.NEVER;
    }
    return normalized.e164;
  };
}

/** A phone that must be filled in. */
export function requiredKenyanPhone(missing: string, invalid: string = MOBILE_ERROR) {
  return z.string().trim().min(1, { error: missing }).transform(toE164(invalid));
}

/** An optional phone: blank becomes null, anything else must normalise. */
export function optionalKenyanPhone(invalid: string = PHONE_ERROR) {
  const normalize = toE164(invalid);
  return z
    .string()
    .trim()
    .transform((value, ctx) => (value === "" ? null : normalize(value, ctx)));
}

/**
 * The WhatsApp number of a profile or agency form. Ticked "same as phone": the phone, and the
 * WhatsApp field is ignored, valid or not. Otherwise the field is its own optional mobile number.
 */
export function resolveWhatsapp(
  { phone, sameAsPhone, whatsapp }: { phone: string | null; sameAsPhone: boolean; whatsapp: string | undefined },
  ctx: z.RefinementCtx,
): string | null {
  if (sameAsPhone) return phone;
  const parsed = optionalKenyanPhone(MOBILE_ERROR).safeParse(whatsapp ?? "");
  if (!parsed.success) {
    ctx.addIssue({ code: "custom", message: MOBILE_ERROR, path: ["whatsapp"] });
    return z.NEVER;
  }
  return parsed.data;
}
