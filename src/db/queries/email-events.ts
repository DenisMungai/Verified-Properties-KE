import "server-only";
import { sql } from "drizzle-orm";
import type { DbExecutor } from "@/db/executor";
import { emailEvents } from "@/db/schema";
import { EMAIL_EVENT_WINDOW_MS, type EmailDeliveryStats } from "@/lib/monitoring/rules";

/** Bounces and complaints from Resend's webhook (prompt `resend-bounce-complaint-webhooks`). */

export interface EmailEventRow {
  webhookId: string;
  eventType: "bounced" | "complained";
  bounceType: string | null;
  bounceSubType: string | null;
  resendEmailId: string;
  recipientMasked: string;
  subject: string;
  occurredAt: Date;
}

/** Inserts once per `webhook_id`: a redelivered event changes nothing. True when a row was added. */
export async function recordEmailEvent(db: DbExecutor, event: EmailEventRow): Promise<boolean> {
  const inserted = await db
    .insert(emailEvents)
    .values(event)
    .onConflictDoNothing({ target: emailEvents.webhookId })
    .returning({ id: emailEvents.id });
  return inserted.length > 0;
}

/**
 * Complaints and permanent bounces received in the judging window, for the `email_delivery` ops
 * check. Served by `email_events_created_idx`; the table only grows by bounces and complaints, so
 * it stays small.
 */
export async function readEmailDeliveryStats(db: DbExecutor, now: Date): Promise<EmailDeliveryStats> {
  const from = new Date(now.getTime() - EMAIL_EVENT_WINDOW_MS).toISOString();
  const result = (await db.execute(sql`
    select
      count(*) filter (where event_type = 'complained')::int as complaints,
      count(*) filter (where event_type = 'bounced' and bounce_type = 'Permanent')::int as hard_bounces
    from email_events
    where created_at >= ${from}::timestamptz`)) as unknown as {
    rows: { complaints: number; hard_bounces: number }[];
  };
  const row = result.rows[0] ?? { complaints: 0, hard_bounces: 0 };
  return { complaints: Number(row.complaints), hardBounces: Number(row.hard_bounces) };
}
