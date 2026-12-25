import { describe, expect, it, vi } from "vitest";
import type { MessageAlert } from "@/db/queries/message-alerts";
import type { DbExecutor } from "@/db/executor";
import { EmailNotConfiguredError, EmailSenderUnavailableError } from "@/lib/email/send";
import { deliverMessageAlert } from "./message-alerts";
import type { NotificationDeps } from "./deps";

/**
 * Prompt `reminder-email-attempt-guard`: a delivery whose email could not be sent at all is
 * released, not failed, so it keeps its retry budget. The row-level proof is in
 * `notifications.integration.test.ts`; this pins the branch each outcome takes.
 */

interface Write {
  op: "update" | "delete";
  payload?: Record<string, unknown>;
}

/** The thin slice of the Drizzle builder these two queries use. */
function recordingDb(): { db: DbExecutor; writes: Write[] } {
  const writes: Write[] = [];
  let current: Write | null = null;
  const chain = {
    set(payload: Record<string, unknown>) {
      if (current) current.payload = payload;
      return chain;
    },
    where() {
      return chain;
    },
    then(resolve: (rows: unknown[]) => void) {
      resolve([]);
    },
  };
  const db = {
    update() {
      current = { op: "update" };
      writes.push(current);
      return chain;
    },
    delete() {
      current = { op: "delete" };
      writes.push(current);
      return chain;
    },
  };
  return { db: db as unknown as DbExecutor, writes };
}

const alert: MessageAlert = {
  conversationId: "0b6f3a1e-0000-4000-8000-000000000001",
  messageId: "0b6f3a1e-0000-4000-8000-000000000002",
  recipientUserId: "0b6f3a1e-0000-4000-8000-000000000003",
  recipientEmail: "wanjiru@example.com",
  recipientName: "Wanjiru Kamau",
  emailVerified: true,
  listingTitle: "2 bedroom apartment, Kilimani",
  unreadCount: 2,
  closed: false,
  blocked: false,
  read: false,
};

function deps(db: DbExecutor, email: NotificationDeps["email"]): NotificationDeps {
  return { db, email, now: () => new Date("2026-12-25T09:00:00Z"), appUrl: "https://app.example" };
}

describe("deliverMessageAlert when email is unavailable", () => {
  it("releases the claim and spends no attempt", async () => {
    const { db, writes } = recordingDb();
    const outcome = await deliverMessageAlert(
      deps(db, async () => {
        throw new EmailNotConfiguredError();
      }),
      alert,
    );
    expect(outcome).toBe("unavailable");
    expect(writes).toHaveLength(1);
    expect(writes[0].op).toBe("update");
    expect(writes[0].payload).toMatchObject({ status: "failed", lastError: "email_unavailable" });
    // The attempt this run took is given back.
    expect(writes[0].payload).toHaveProperty("attempts");
  });

  it("does the same for a refused sender, and keeps no address in last_error", async () => {
    const { db, writes } = recordingDb();
    const outcome = await deliverMessageAlert(
      deps(db, async () => {
        throw new EmailSenderUnavailableError("validation_error");
      }),
      alert,
    );
    expect(outcome).toBe("unavailable");
    expect(writes[0].payload?.lastError).toBe("email_unavailable");
    const strings = Object.values(writes[0].payload ?? {}).filter((v): v is string => typeof v === "string");
    expect(strings.join("|")).not.toContain("example.com");
  });

  it("still spends an attempt on a real send failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, writes } = recordingDb();
    const outcome = await deliverMessageAlert(
      deps(db, async () => {
        const failure = new Error("Resend rejected the email: internal_server_error");
        failure.name = "ResendDown";
        throw failure;
      }),
      alert,
    );
    expect(outcome).toBe("failed");
    expect(writes[0].payload).toMatchObject({ status: "failed", lastError: "ResendDown" });
    expect(writes[0].payload).not.toHaveProperty("attempts");
    error.mockRestore();
  });

  it("records a send unchanged", async () => {
    const { db, writes } = recordingDb();
    expect(await deliverMessageAlert(deps(db, async () => {}), alert)).toBe("sent");
    expect(writes[0].payload).toMatchObject({ status: "sent" });
  });
});
