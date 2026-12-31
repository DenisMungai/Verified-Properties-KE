import { z } from "zod";
import { resolveWhatsapp } from "./phone";
import { checkbox, optionalKenyanMobile, optionalPublicEmail } from "./profile";

/**
 * An agency's office contacts (prompt lister-contact-buttons decision 10). All optional. Only these
 * fields are read from the form; the agency itself is found on the server, never from the browser.
 */
export const agencyContactSchema = z
  .object({
    phone: optionalKenyanMobile,
    /** Ticked: WhatsApp uses the office phone and the WhatsApp field is ignored, valid or not. */
    whatsappSameAsPhone: checkbox,
    whatsapp: z.string().optional(),
    email: optionalPublicEmail,
  })
  .transform(({ whatsappSameAsPhone, whatsapp, ...rest }, ctx) => ({
    ...rest,
    whatsapp: resolveWhatsapp({ phone: rest.phone, sameAsPhone: whatsappSameAsPhone, whatsapp }, ctx),
  }));

export type AgencyContactInput = z.infer<typeof agencyContactSchema>;
