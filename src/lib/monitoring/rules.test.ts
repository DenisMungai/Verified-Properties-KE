import { describe, expect, it } from "vitest";
import { JOB_INTERVAL_MS } from "@/lib/jobs/schedules";
import { JOB_NAMES, type JobName } from "@/lib/jobs/types";
import {
  DATABASE_DOWN,
  evaluateOps,
  opsBody,
  runOpsChecks,
  webhooksStalled,
  type JobHealth,
  type WebhookStats,
} from "./rules";

const NOW = new Date("2026-11-10T12:00:00Z");
const QUIET: WebhookStats = { confirmed: 0, missing: 0, rejected: 0 };

function healthyJobs(): Map<JobName, JobHealth> {
  return new Map(JOB_NAMES.map((job) => [job, { lastFinished: new Date(NOW.getTime() - 60_000), hasRun: true, latestStatus: "ok" }]));
}

describe("ops health rules (prompt S21 decision 3)", () => {
  it("passes with fresh jobs", () => {
    const result = evaluateOps({ jobs: healthyJobs(), webhooks: QUIET }, NOW);
    expect(result.ok).toBe(true);
    expect(opsBody(result)).toEqual({
      status: "ok",
      checks: { database: "ok", jobs_overdue: "ok", jobs_failing: "ok", payment_webhooks: "ok" },
    });
  });

  it("names an overdue job (no finished run in twice its interval), ignoring jobs that never ran", () => {
    const jobs = healthyJobs();
    const [first, second] = JOB_NAMES;
    jobs.set(first, { lastFinished: new Date(NOW.getTime() - 2 * JOB_INTERVAL_MS[first] - 1), hasRun: true, latestStatus: "ok" });
    jobs.set(second, { lastFinished: undefined, hasRun: false, latestStatus: undefined });
    const result = evaluateOps({ jobs, webhooks: QUIET }, NOW);
    expect(result.checks.jobs_overdue).toBe("fail");
    expect(result.overdueJobs).toEqual([first]);
    expect(opsBody(result)).toMatchObject({ status: "fail", overdueJobs: [first] });
  });

  it("names a job whose latest run failed", () => {
    const jobs = healthyJobs();
    const job = JOB_NAMES[2];
    jobs.set(job, { ...jobs.get(job)!, latestStatus: "failed" });
    const result = evaluateOps({ jobs, webhooks: QUIET }, NOW);
    expect(result.checks.jobs_failing).toBe("fail");
    expect(result.failingJobs).toEqual([job]);
  });

  it("reports only the database when reads fail", async () => {
    const failing = async () => {
      throw new Error("connection refused");
    };
    const webhooks = async () => QUIET;
    expect(await runOpsChecks({ readJobs: failing, readWebhooks: webhooks }, NOW)).toEqual(DATABASE_DOWN);
    expect(await runOpsChecks({ readJobs: async () => healthyJobs(), readWebhooks: failing }, NOW)).toEqual(DATABASE_DOWN);
    expect(opsBody(DATABASE_DOWN)).toMatchObject({ status: "fail", checks: { database: "fail", payment_webhooks: "ok" } });
  });

  it("never puts more than names in the body", () => {
    const jobs = healthyJobs();
    jobs.set(JOB_NAMES[0], { ...jobs.get(JOB_NAMES[0])!, latestStatus: "failed" });
    const body = JSON.stringify(opsBody(evaluateOps({ jobs, webhooks: QUIET }, NOW)));
    expect(Object.keys(JSON.parse(body)).sort()).toEqual(["checks", "failingJobs", "status"]);
  });
});

describe("Paystack webhook stall check (prompt `paystack-webhook-stall-check`)", () => {
  it("says nothing on no traffic, or on too few confirmations to judge", () => {
    expect(webhooksStalled(QUIET)).toBe(false);
    // One confirmation with no webhook is one payer, not an outage.
    expect(webhooksStalled({ confirmed: 1, missing: 1, rejected: 0 })).toBe(false);
  });

  it("passes when the webhooks arrived", () => {
    expect(webhooksStalled({ confirmed: 9, missing: 0, rejected: 0 })).toBe(false);
    // Below the share: a minority without a webhook is late delivery, not a stall.
    expect(webhooksStalled({ confirmed: 5, missing: 2, rejected: 0 })).toBe(false);
  });

  it("fails when at least half of two or more confirmations got no webhook", () => {
    expect(webhooksStalled({ confirmed: 2, missing: 2, rejected: 0 })).toBe(true);
    expect(webhooksStalled({ confirmed: 4, missing: 2, rejected: 0 })).toBe(true);
    // Half the share, but only one payment: still one payer.
    expect(webhooksStalled({ confirmed: 2, missing: 1, rejected: 0 })).toBe(false);
  });

  it("fails on a single refused webhook, with no confirmations at all", () => {
    expect(webhooksStalled({ confirmed: 0, missing: 0, rejected: 1 })).toBe(true);
  });

  it("fails the check and carries the counts in the body", () => {
    const webhooks: WebhookStats = { confirmed: 3, missing: 3, rejected: 0 };
    const result = evaluateOps({ jobs: healthyJobs(), webhooks }, NOW);
    expect(result.ok).toBe(false);
    expect(result.checks.payment_webhooks).toBe("fail");
    const body = JSON.parse(JSON.stringify(opsBody(result)));
    expect(Object.keys(body).sort()).toEqual(["checks", "status", "webhooks"]);
    expect(body.webhooks).toEqual({ confirmed: 3, missing: 3, rejected: 0 });
  });
});
