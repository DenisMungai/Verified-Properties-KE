import { z } from "zod";

/**
 * Reading payment rows written before Paystack became the only gateway. M-Pesa Paybill (C2B) was
 * removed as a payment path, but its `payment_events` rows are append-only and still shown to
 * billing admins, so the payload shape has to stay readable. Nothing here accepts new payments.
 */

/** M-Pesa receipt, e.g. "QBS12ABCDE"; copied verbatim from the removed payload module. */
const RECEIPT_PATTERN = /^[A-Z0-9]{8,20}$/;

const amountLike = z.union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)]).transform((v) => Number(v));

const c2bSchema = z.object({
  TransID: z.string().regex(RECEIPT_PATTERN),
  TransAmount: amountLike,
  BusinessShortCode: z.union([z.string(), z.number()]).transform(String),
  BillRefNumber: z.string().default(""),
  MSISDN: z.union([z.string(), z.number()]).transform(String).optional(),
});

export interface C2bPayment {
  transId: string;
  amount: number;
  shortcode: string;
  /** Trimmed and upper-cased so "vpk0000012 " matches VPK0000012. */
  billRef: string;
  /** Raw MSISDN; newer APIs mask it, so it may not be a usable number. */
  msisdn: string | null;
}

export function parseC2b(body: unknown): C2bPayment | null {
  const parsed = c2bSchema.safeParse(body);
  if (!parsed.success) return null;
  const d = parsed.data;
  return {
    transId: d.TransID,
    amount: d.TransAmount,
    shortcode: d.BusinessShortCode,
    billRef: d.BillRefNumber.trim().toUpperCase(),
    msisdn: d.MSISDN ?? null,
  };
}
