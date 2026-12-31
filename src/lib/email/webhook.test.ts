/** Resend bounce/complaint webhook (prompt `resend-bounce-complaint-webhooks`), database mocked. */
import { Resend } from "resend";
import { Webhook } from "standardwebhooks";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailEventRow } from "@/db/queries/email-events";

const recorded: EmailEventRow[] = [];
const seen = new Set<string>();
vi.mock("@/db/queries/email-events", () => ({
  recordEmailEvent: async (_db: unknown, row: EmailEventRow) => {
    if (seen.has(row.webhookId)) return false;
    seen.add(row.webhookId);
    recorded.push(row);
    return true;
  },
}));

const { handleEmailWebhook, isOurSender, senderDomain } = await import("./webhook");

// A throwaway secret for these tests only (base64 of "test-only-signing-secret").
const SECRET = `whsec_${Buffer.from("test-only-signing-secret").toString("base64")}`;
const resend = new Resend("re_test_only");
const signer = new Webhook(SECRET);
const lines: string[] = [];

function deps(ourDomain: string | null = "verifiedproperties.co.ke") {
  return {
    db: {} as never,
    ourDomain,
    verify: (payload: string, headers: { id: string; timestamp: string; signature: string }) =>
      resend.webhooks.verify({ payload, headers, webhookSecret: SECRET }),
    log: (line: string) => lines.push(line),
  };
}

function bounced(from = "VerifiedPropertiesKE <no-reply@verifiedproperties.co.ke>", type = "Permanent") {
  return {
    type: "email.bounced",
    created_at: "2027-01-01T08:00:00.000Z",
    data: {
      created_at: "2027-01-01T07:59:58.000Z",
      email_id: "em_123",
      message_id: "<m@x>",
      from,
      to: ["wanjiru@example.com"],
      subject: "Reset your password",
      bounce: { type, subType: "General", message: "550 wanjiru@example.com does not exist" },
    },
  };
}

function complained() {
  const data: Partial<ReturnType<typeof bounced>["data"]> = { ...bounced().data };
  delete data.bounce;
  return { type: "email.complained", created_at: "2027-01-01T08:00:00.000Z", data };
}

function signedRequest(event: unknown, id = "msg_1", tamper = false): Request {
  const body = JSON.stringify(event);
  const now = new Date();
  const signature = signer.sign(id, now, body);
  return new Request("https://verifiedproperties.co.ke/api/email/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "svix-id": id,
      "svix-timestamp": String(Math.floor(now.getTime() / 1000)),
      "svix-signature": signature,
    },
    body: tamper ? body.replace("Permanent", "Transient") : body,
  });
}

beforeEach(() => {
  recorded.length = 0;
  seen.clear();
  lines.length = 0;
});

describe("senderDomain / isOurSender", () => {
  it("reads the domain of a named or bare address, lower-cased", () => {
    expect(senderDomain("VerifiedPropertiesKE <no-reply@VerifiedProperties.co.ke>")).toBe("verifiedproperties.co.ke");
    expect(senderDomain("no-reply@verifiedproperties.co.ke")).toBe("verifiedproperties.co.ke");
    expect(senderDomain(undefined)).toBeNull();
    expect(senderDomain("")).toBeNull();
    expect(senderDomain("not-an-address")).toBeNull();
  });

  it("matches only our own domain, never a subdomain or another project", () => {
    const ours = "verifiedproperties.co.ke";
    expect(isOurSender("x <a@verifiedproperties.co.ke>", ours)).toBe(true);
    expect(isOurSender("x <a@send.prettyflyliving.com>", ours)).toBe(false);
    expect(isOurSender("x <a@fitconnect.co.ke>", ours)).toBe(false);
    expect(isOurSender("x <a@mail.verifiedproperties.co.ke>", ours)).toBe(false);
    expect(isOurSender("x <a@verifiedproperties.co.ke>", null)).toBe(false);
  });
});

describe("handleEmailWebhook", () => {
  it("404s when the webhook is not configured", async () => {
    expect(await handleEmailWebhook(null, signedRequest(bounced()))).toEqual({ status: 404 });
  });

  it("refuses a tampered body or missing signature headers with 401 and stores nothing", async () => {
    expect(await handleEmailWebhook(deps(), signedRequest(bounced(), "msg_1", true))).toEqual({ status: 401 });
    const unsigned = new Request("https://x.test", { method: "POST", body: JSON.stringify(bounced()) });
    expect(await handleEmailWebhook(deps(), unsigned)).toEqual({ status: 401 });
    expect(recorded).toEqual([]);
  });

  it("records a hard bounce with a masked recipient and no bounce message", async () => {
    expect(await handleEmailWebhook(deps(), signedRequest(bounced()))).toEqual({ status: 200 });
    expect(recorded).toEqual([
      {
        webhookId: "msg_1",
        eventType: "bounced",
        bounceType: "Permanent",
        bounceSubType: "General",
        resendEmailId: "em_123",
        recipientMasked: "w•••@example.com",
        subject: "Reset your password",
        occurredAt: new Date("2027-01-01T08:00:00.000Z"),
      },
    ]);
    expect(JSON.stringify(recorded)).not.toContain("wanjiru");
    expect(lines).toEqual(["[email] bounce type=Permanent sub=General to=w•••@example.com"]);
  });

  it("records a complaint", async () => {
    expect(await handleEmailWebhook(deps(), signedRequest(complained(), "msg_2"))).toEqual({ status: 200 });
    expect(recorded).toMatchObject([{ webhookId: "msg_2", eventType: "complained", bounceType: null }]);
    expect(lines).toEqual(["[email] complaint to=w•••@example.com"]);
  });

  it("stores a redelivered event once", async () => {
    await handleEmailWebhook(deps(), signedRequest(bounced(), "msg_3"));
    expect(await handleEmailWebhook(deps(), signedRequest(bounced(), "msg_3"))).toEqual({ status: 200 });
    expect(recorded).toHaveLength(1);
    expect(lines[1]).toContain("(duplicate)");
  });

  it("acknowledges another project's events without storing them", async () => {
    const foreign = bounced("Prettyfly <hello@send.prettyflyliving.com>");
    expect(await handleEmailWebhook(deps(), signedRequest(foreign))).toEqual({ status: 200 });
    expect(recorded).toEqual([]);
    expect(lines).toEqual(["[email] webhook ignored: other domain"]);
  });

  it("acknowledges every event when EMAIL_FROM is unset", async () => {
    expect(await handleEmailWebhook(deps(null), signedRequest(bounced()))).toEqual({ status: 200 });
    expect(recorded).toEqual([]);
  });

  it("acknowledges event types it does not handle", async () => {
    const delivered = { ...bounced(), type: "email.delivered" };
    expect(await handleEmailWebhook(deps(), signedRequest(delivered))).toEqual({ status: 200 });
    expect(recorded).toEqual([]);
    expect(lines).toEqual(["[email] webhook ignored: event=email.delivered"]);
  });
});
