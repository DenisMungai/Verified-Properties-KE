/** The two health routes (prompt S21 decisions 2–3), with the database and env mocked. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const ping = vi.fn<() => Promise<void>>();
const jobs = vi.fn();
const webhooks = vi.fn();
const email = vi.fn();
let opsToken: string | undefined = "t".repeat(32);

vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("@/db", () => ({ getDb: () => ({}) }));
vi.mock("@/db/queries/ops-health", () => ({
  pingDatabase: () => ping(),
  readJobHealth: () => jobs(),
  readWebhookStats: () => webhooks(),
}));
vi.mock("@/db/queries/email-events", () => ({ readEmailDeliveryStats: () => email() }));
vi.mock("@/lib/env", () => ({ getServerEnv: () => ({ OPS_HEALTH_TOKEN: opsToken }) }));

const health = await import("./route");
const ops = await import("./ops/[token]/route");

const call = (token: string) => ops.GET(new Request("http://x.test"), { params: Promise.resolve({ token }) });

describe("GET /api/health", () => {
  beforeEach(() => { ping.mockReset(); });

  it("returns only { status: ok } without touching the database", async () => {
    const res = await health.GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    // A query here every 5 minutes kept Neon's compute from ever scaling to zero.
    expect(ping).not.toHaveBeenCalled();
  });
});

describe("GET /api/health/ops/[token]", () => {
  beforeEach(() => {
    opsToken = "t".repeat(32);
    jobs.mockReset();
    jobs.mockResolvedValue(new Map());
    webhooks.mockReset();
    webhooks.mockResolvedValue({ confirmed: 0, missing: 0, rejected: 0 });
    email.mockReset();
    email.mockResolvedValue({ complaints: 0, hardBounces: 0 });
  });

  it("404s with no body for a wrong or missing token, or when no token is configured", async () => {
    for (const token of ["wrong", "t".repeat(31), ""]) {
      const res = await call(token);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
    }
    opsToken = undefined;
    expect((await call("t".repeat(32))).status).toBe(404);
  });

  it("returns 200 with every check ok on a healthy system", async () => {
    const res = await call("t".repeat(32));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ok",
      checks: { database: "ok", jobs_overdue: "ok", jobs_failing: "ok", payment_webhooks: "ok", email_delivery: "ok" },
    });
  });

  it("returns 503 with the counts when Paystack's webhooks have stalled", async () => {
    webhooks.mockResolvedValue({ confirmed: 2, missing: 2, rejected: 0 });
    const res = await call("t".repeat(32));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      status: "fail",
      checks: { database: "ok", jobs_overdue: "ok", jobs_failing: "ok", payment_webhooks: "fail", email_delivery: "ok" },
      webhooks: { confirmed: 2, missing: 2, rejected: 0 },
    });
  });

  it("returns 503 with the two counts on a spam complaint", async () => {
    email.mockResolvedValue({ complaints: 1, hardBounces: 0 });
    const res = await call("t".repeat(32));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      status: "fail",
      checks: { database: "ok", jobs_overdue: "ok", jobs_failing: "ok", payment_webhooks: "ok", email_delivery: "fail" },
      email: { complaints: 1, hardBounces: 0 },
    });
  });

  it("returns 503 naming only the database when reads fail", async () => {
    jobs.mockImplementation(async () => {
      throw new Error("boom");
    });
    const res = await call("t".repeat(32));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ checks: { database: "fail" } });
  });
});
