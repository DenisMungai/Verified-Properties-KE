import { describe, expect, it } from "vitest";
import { createMemoryWakeGate, createNoopWakeGate, isGatedJob, WAKE_FLOOR_MIN } from "./wake";

/**
 * The gate's contract (prompt `jobs-redis-wake-gate`). The memory gate implements the same rules
 * as the Upstash one, so these pin the decision logic without reaching for Redis.
 */

const T0 = new Date("2026-12-17T06:00:00.000Z");
const at = (minutes: number): Date => new Date(T0.getTime() + minutes * 60_000);

describe("isGatedJob", () => {
  it("gates only the two polling jobs", () => {
    expect(isGatedJob("notifications")).toBe(true);
    expect(isGatedJob("payment-checks")).toBe(true);
    expect(isGatedJob("grace-expiry")).toBe(false);
    expect(isGatedJob("reconciliation")).toBe(false);
  });
});

describe("shouldRun", () => {
  it("runs the first time it is asked, so a cold gate never blocks a job", async () => {
    const gate = createMemoryWakeGate();
    expect(await gate.shouldRun("notifications", T0)).toMatchObject({ run: true });
  });

  it("skips once it has run and nothing is due", async () => {
    const gate = createMemoryWakeGate();
    await gate.shouldRun("notifications", T0);
    expect(await gate.shouldRun("notifications", at(5))).toMatchObject({ run: false });
    expect(await gate.shouldRun("notifications", at(10))).toMatchObject({ run: false });
  });

  it("runs once the scheduled time arrives, not before", async () => {
    const gate = createMemoryWakeGate();
    await gate.shouldRun("notifications", T0);
    await gate.schedule("notifications", at(5));
    expect(await gate.shouldRun("notifications", at(4))).toMatchObject({ run: false });
    expect(await gate.shouldRun("notifications", at(5))).toMatchObject({ run: true });
  });

  it("runs on the floor even with nothing due, so a lost marker only delays work", async () => {
    const gate = createMemoryWakeGate();
    await gate.shouldRun("notifications", T0);
    expect(await gate.shouldRun("notifications", at(WAKE_FLOOR_MIN - 1))).toMatchObject({ run: false });
    expect(await gate.shouldRun("notifications", at(WAKE_FLOOR_MIN))).toMatchObject({ run: true });
  });

  it("keeps each job's state apart", async () => {
    const gate = createMemoryWakeGate();
    await gate.shouldRun("notifications", T0);
    await gate.shouldRun("payment-checks", T0);
    await gate.schedule("payment-checks", at(1));
    expect(await gate.shouldRun("notifications", at(2))).toMatchObject({ run: false });
    expect(await gate.shouldRun("payment-checks", at(2))).toMatchObject({ run: true });
  });
});

describe("schedule", () => {
  it("keeps the earliest pending time", async () => {
    const gate = createMemoryWakeGate();
    await gate.shouldRun("notifications", T0);
    await gate.schedule("notifications", at(30));
    await gate.schedule("notifications", at(10));
    await gate.schedule("notifications", at(45));
    expect(await gate.shouldRun("notifications", at(10))).toMatchObject({ run: true });
  });
});

describe("settle", () => {
  it("clears the marker when the run drained everything", async () => {
    const gate = createMemoryWakeGate();
    await gate.shouldRun("notifications", T0);
    await gate.schedule("notifications", at(5));
    const decision = await gate.shouldRun("notifications", at(5));
    await gate.settle("notifications", decision.marker, null);
    expect(await gate.shouldRun("notifications", at(6))).toMatchObject({ run: false });
  });

  it("re-arms the marker when work is still outstanding", async () => {
    const gate = createMemoryWakeGate();
    await gate.shouldRun("notifications", T0);
    await gate.schedule("notifications", at(5));
    const decision = await gate.shouldRun("notifications", at(5));
    await gate.settle("notifications", decision.marker, at(20));
    expect(await gate.shouldRun("notifications", at(19))).toMatchObject({ run: false });
    expect(await gate.shouldRun("notifications", at(20))).toMatchObject({ run: true });
  });

  it("leaves a producer's write that landed mid-run alone", async () => {
    const gate = createMemoryWakeGate();
    await gate.shouldRun("notifications", T0);
    await gate.schedule("notifications", at(5));
    const decision = await gate.shouldRun("notifications", at(5));
    // A message arrives while the run is in flight: sooner than the marker the run read.
    await gate.schedule("notifications", at(2));
    await gate.settle("notifications", decision.marker, null);
    expect(await gate.shouldRun("notifications", at(6))).toMatchObject({ run: true });
  });
});

describe("noop gate", () => {
  it("always runs, so `jobs:run` and the job tests are never gated", async () => {
    const gate = createNoopWakeGate();
    await gate.schedule("notifications", at(60));
    expect(await gate.shouldRun("notifications", T0)).toMatchObject({ run: true, marker: null });
    expect(await gate.shouldRun("notifications", T0)).toMatchObject({ run: true });
  });
});
