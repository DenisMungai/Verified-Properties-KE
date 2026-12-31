import { z } from "zod";
import { LISTER_TYPES } from "@/lib/roles";
import { MOBILE_ERROR, optionalKenyanPhone, requiredKenyanPhone, resolveWhatsapp } from "./phone";

/** An optional Kenyan mobile number a lister publishes: blank becomes null. */
export const optionalKenyanMobile = optionalKenyanPhone(MOBILE_ERROR);

/** An optional public email: blank becomes null. */
export const optionalPublicEmail = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => (value === "" ? null : value))
  .pipe(z.union([z.null(), z.email({ error: "Enter a valid email address, or leave it blank." })]));

/** A checkbox: present ("on") when ticked, absent otherwise. */
export const checkbox = z
  .string()
  .optional()
  .transform((value) => value === "on");

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, { error: message })
    .transform((value) => (value === "" ? null : value));

/**
 * Lister onboarding / profile. Only these fields are read from the form; anything else the
 * client sends (role, verification, agency) is ignored because it never reaches the schema output.
 */
export const listerProfileSchema = z
  .object({
    listerType: z.enum(LISTER_TYPES, { error: "Choose how you list property." }),
    displayName: z
      .string()
      .trim()
      .min(2, { error: "Enter the name buyers will see." })
      .max(80, { error: "Use at most 80 characters." }),
    phone: requiredKenyanPhone("Enter a phone number buyers can call."),
    /** Ticked: WhatsApp uses the phone number and the WhatsApp field is ignored, valid or not. */
    whatsappSameAsPhone: checkbox,
    whatsapp: z.string().optional(),
    publicEmail: optionalPublicEmail,
    bio: optionalText(600, "Use at most 600 characters."),
  })
  .transform(({ whatsappSameAsPhone, whatsapp, ...rest }, ctx) => ({
    ...rest,
    whatsapp: resolveWhatsapp({ phone: rest.phone, sameAsPhone: whatsappSameAsPhone, whatsapp }, ctx),
  }));

export type ListerProfileInput = z.infer<typeof listerProfileSchema>;
