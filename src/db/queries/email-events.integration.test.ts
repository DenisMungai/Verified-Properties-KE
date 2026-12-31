import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DbExecutor } from "@/db/executor";
import * as schema from "@/db/schema";
import { readEmailDeliveryStats, recordEmailEvent, type EmailEventRow } from "./email-events";

/**
 * `email_events` against a migrated database (drizzle/0016): one row per webhook delivery, the
 * append-only trigger, and the ops read. Needs TEST_DATABASE_URL; skipped otherwise. Each test runs
 * in a transaction that is rolled back, so the append-only table keeps nothing.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("email_events", { timeout: 30_000 }, () => {
  const client = new Client({ connectionString: url });
  const db = drizzle({ client, schema }) as unknown as DbExecutor;

  const row = (webhookId: string, over: Partial<EmailEventRow> = {}): EmailEventRow => ({
    webhookId,
    eventType: "bounced",
    bounceType: "Permanent",
    bounceSubType: "General",
    resendEmailId: "em_test",
    recipientMasked: "w•••@example.com",
    subject: "Reset your password",
    occurredAt: new Date(),
    ...over,
  });

  async function expectRejected(statement: string, params: unknown[] = []): Promise<void> {
    await client.query("SAVEPOINT expect_rejected");
    await expect(client.query(statement, params)).rejects.toThrow();
    await client.query("ROLLBACK TO SAVEPOINT expect_rejected");
  }

  beforeAll(async () => {
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  beforeEach(async () => {
    await client.query("BEGIN");
  });
  afterEach(async () => {
    await client.query("ROLLBACK");
  });

  it("stores a webhook delivery once", async () => {
    expect(await recordEmailEvent(db, row("it_msg_1"))).toBe(true);
    expect(await recordEmailEvent(db, row("it_msg_1"))).toBe(false);
    const { rows } = await client.query(`select count(*)::int as n from email_events where webhook_id = 'it_msg_1'`);
    expect(rows[0].n).toBe(1);
  });

  it("is append-only and rejects an unknown event type", async () => {
    await recordEmailEvent(db, row("it_msg_2"));
    await expectRejected(`update email_events set subject = 'x' where webhook_id = 'it_msg_2'`);
    await expectRejected(`delete from email_events where webhook_id = 'it_msg_2'`);
    await expectRejected(
      `insert into email_events (webhook_id, event_type, resend_email_id, recipient_masked, subject, occurred_at)
       values ('it_msg_bad', 'delivered', 'em', 'w•••@example.com', 's', now())`,
    );
  });

  it("counts complaints and permanent bounces in the window, not transient ones", async () => {
    const before = await readEmailDeliveryStats(db, new Date());
    await recordEmailEvent(db, row("it_msg_3"));
    await recordEmailEvent(db, row("it_msg_4", { bounceType: "Transient" }));
    await recordEmailEvent(db, row("it_msg_5", { eventType: "complained", bounceType: null, bounceSubType: null }));
    const after = await readEmailDeliveryStats(db, new Date());
    expect(after.hardBounces - before.hardBounces).toBe(1);
    expect(after.complaints - before.complaints).toBe(1);
  });
});
