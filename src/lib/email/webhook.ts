import "server-only";
import type { WebhookEventPayload } from "resend";
import type { DbExecutor } from "@/db/executor";
import { recordEmailEvent, type EmailEventRow } from "@/db/queries/email-events";
import { readRawBody } from "@/lib/payments/body";
import { maskEmail } from "./send";

/**
 * Resend's webhook for bounces and complaints (prompt `resend-bounce-complaint-webhooks`). Order
 * matters, as in the Paystack webhook: the signature is checked on the raw bytes before anything
 * is parsed or stored. Resend webhooks are account-wide, and the account also sends for other
 * projects, so an event from another sender's domain is acknowledged (so Resend stops retrying)
 * and never stored: it carries another project's recipients.
 */

const SUBJECT_MAX = 200;

export interface SvixHeaders {
  id: string;
  timestamp: string;
  signature: string;
}

export interface EmailWebhookDeps {
  db: DbExecutor;
  /** Our sender's domain, from `EMAIL_FROM`; null when unset, so no event is ours. */
  ourDomain: string | null;
  /** Throws when the signature does not match (Resend SDK `webhooks.verify`). */
  verify: (payload: string, headers: SvixHeaders) => WebhookEventPayload;
  log?: (line: string) => void;
}

export type EmailWebhookResult = { status: number };

/** The domain of the address in `Name <a@b.c>` or `a@b.c`, lower-cased; null when there is none. */
export function senderDomain(address: string | undefined | null): string | null {
  if (!address) return null;
  const inner = /<([^>]*)>/.exec(address)?.[1] ?? address;
  const at = inner.lastIndexOf("@");
  if (at < 1) return null;
  const domain = inner.slice(at + 1).trim().toLowerCase();
  return domain || null;
}

export function isOurSender(from: string, ourDomain: string | null): boolean {
  return ourDomain !== null && senderDomain(from) === ourDomain;
}

function svixHeaders(headers: Headers): SvixHeaders | null {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signature = headers.get("svix-signature");
  return id && timestamp && signature ? { id, timestamp, signature } : null;
}

type DeliveryEvent = Extract<WebhookEventPayload, { type: "email.bounced" | "email.complained" }>;

function isDeliveryEvent(event: WebhookEventPayload): event is DeliveryEvent {
  return event.type === "email.bounced" || event.type === "email.complained";
}

/** The stored row: masked recipient, no bounce message (it can quote the full address). */
export function toEmailEventRow(webhookId: string, event: DeliveryEvent): EmailEventRow {
  const bounce = event.type === "email.bounced" ? event.data.bounce : undefined;
  return {
    webhookId,
    eventType: event.type === "email.bounced" ? "bounced" : "complained",
    bounceType: bounce?.type ?? null,
    bounceSubType: bounce?.subType ?? null,
    resendEmailId: event.data.email_id,
    recipientMasked: maskEmail(event.data.to[0] ?? ""),
    subject: (event.data.subject ?? "").slice(0, SUBJECT_MAX),
    occurredAt: new Date(event.created_at),
  };
}

function verifySafely(deps: EmailWebhookDeps, payload: string, headers: SvixHeaders): WebhookEventPayload | null {
  try {
    return deps.verify(payload, headers);
  } catch {
    return null;
  }
}

export async function handleEmailWebhook(deps: EmailWebhookDeps | null, request: Request): Promise<EmailWebhookResult> {
  if (!deps) return { status: 404 };
  const log = deps.log ?? console.info;
  const body = await readRawBody(request);
  if (!body.ok) return { status: body.status };

  const headers = svixHeaders(request.headers);
  const event = headers ? verifySafely(deps, body.raw.toString("utf8"), headers) : null;
  if (!headers || !event) {
    console.warn("[email] webhook refused: bad signature");
    return { status: 401 };
  }

  if (!isDeliveryEvent(event)) {
    log(`[email] webhook ignored: event=${event.type}`);
    return { status: 200 };
  }
  if (!isOurSender(event.data.from, deps.ourDomain)) {
    log("[email] webhook ignored: other domain");
    return { status: 200 };
  }

  const row = toEmailEventRow(headers.id, event);
  const added = await recordEmailEvent(deps.db, row);
  const detail =
    row.eventType === "bounced"
      ? `bounce type=${row.bounceType ?? "unknown"} sub=${row.bounceSubType ?? "unknown"}`
      : "complaint";
  log(`[email] ${detail} to=${row.recipientMasked}${added ? "" : " (duplicate)"}`);
  return { status: 200 };
}
