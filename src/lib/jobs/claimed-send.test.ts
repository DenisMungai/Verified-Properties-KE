import { describe, expect, it, vi } from "vitest";
import { EmailNotConfiguredError, EmailSenderUnavailableError } from "@/lib/email/send";
import { deliverClaimed, EmailGate, type ClaimedSend, type SendOutcome } from "./claimed-send";

/**
 * Prompt `reminder-email-attempt-guard`: an attempt is spent only when a message reached Resend.
 * These cover the decision itself; the database side is in `jobs.integration.test.ts`.
 */

interface Recorder {
  ops: ClaimedSend;
  calls: string[];
  finished: { status: string; error?: string }[];
}

function recorder(send: () => Promise<SendOutcome>, { claimed = true } = {}): Recorder {
  const calls: string[] = [];
  const finished: { status: string; error?: string }[] = [];
  return {
    calls,
    finished,
    ops: {
      claim: async () => {
        calls.push("claim");
        return claimed;
      },
      release: async () => {
        calls.push("release");
      },
      finish: async (outcome) => {
        calls.push("finish");
        finished.push(outcome);
      },
      send: async () => {
        calls.push("send");
        return send();
      },
    },
  };
}

describe("EmailGate", () => {
  it("is closed from the start when the transport cannot deliver", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(new EmailGate("renewal-reminders", false).usable).toBe(false);
    expect(new EmailGate("renewal-reminders", true).usable).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("closes on an unavailability error and stays open for an ordinary failure", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gate = new EmailGate("renewal-reminders", true);
    expect(gate.closeOn(new Error("Resend rejected the email: internal_server_error"))).toBe(false);
    expect(gate.usable).toBe(true);
    expect(gate.closeOn(new EmailSenderUnavailableError("validation_error"))).toBe(true);
    expect(gate.usable).toBe(false);
    warn.mockRestore();
  });

  it("logs the closure once, however many sends follow", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gate = new EmailGate("notifications", true);
    gate.closeOn(new EmailNotConfiguredError());
    gate.close();
    gate.close();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("deliverClaimed", () => {
  it("claims nothing when email cannot be sent", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gate = new EmailGate("renewal-reminders", false);
    const rec = recorder(async () => ({ status: "sent" }));
    expect(await deliverClaimed(gate, rec.ops)).toBe("unavailable");
    expect(rec.calls).toEqual([]);
    warn.mockRestore();
  });

  it("releases the claim, without finishing it, when the sender is refused mid-send", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gate = new EmailGate("renewal-reminders", true);
    const rec = recorder(async () => {
      throw new EmailSenderUnavailableError("validation_error");
    });
    expect(await deliverClaimed(gate, rec.ops)).toBe("unavailable");
    expect(rec.calls).toEqual(["claim", "send", "release"]);
    expect(rec.finished).toEqual([]);
    // The gate is now closed, so the next row is not claimed at all.
    const next = recorder(async () => ({ status: "sent" }));
    expect(await deliverClaimed(gate, next.ops)).toBe("unavailable");
    expect(next.calls).toEqual([]);
    warn.mockRestore();
  });

  it("releases on an unavailable outcome a sender reports without throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gate = new EmailGate("verification-lifecycle", true);
    const rec = recorder(async () => ({ status: "unavailable" }));
    expect(await deliverClaimed(gate, rec.ops)).toBe("unavailable");
    expect(rec.calls).toEqual(["claim", "send", "release"]);
    expect(gate.usable).toBe(false);
    warn.mockRestore();
  });

  it("still spends an attempt on a real send failure", async () => {
    const gate = new EmailGate("renewal-reminders", true);
    const rec = recorder(async () => {
      const error = new Error("Resend rejected the email: internal_server_error");
      error.name = "ResendDown";
      throw error;
    });
    expect(await deliverClaimed(gate, rec.ops)).toBe("failed");
    expect(rec.calls).toEqual(["claim", "send", "finish"]);
    expect(rec.finished).toEqual([{ status: "failed", error: "ResendDown" }]);
    expect(gate.usable).toBe(true);
  });

  it("records a send and a skip as before", async () => {
    const gate = new EmailGate("renewal-reminders", true);
    const sent = recorder(async () => ({ status: "sent" }));
    expect(await deliverClaimed(gate, sent.ops)).toBe("sent");
    expect(sent.finished).toEqual([{ status: "sent" }]);
    const skipped = recorder(async () => ({ status: "skipped", error: "no_phone" }));
    expect(await deliverClaimed(gate, skipped.ops)).toBe("skipped");
    expect(skipped.finished).toEqual([{ status: "skipped", error: "no_phone" }]);
  });

  it("reports an already-handled row and sends nothing", async () => {
    const rec = recorder(async () => ({ status: "sent" }), { claimed: false });
    expect(await deliverClaimed(new EmailGate("renewal-reminders", true), rec.ops)).toBe("already_handled");
    expect(rec.calls).toEqual(["claim"]);
  });

  it("ignores the gate for a channel email cannot affect, such as SMS", async () => {
    const rec = recorder(async () => ({ status: "sent" }));
    expect(await deliverClaimed(null, rec.ops)).toBe("sent");
    expect(rec.calls).toEqual(["claim", "send", "finish"]);
  });
});
