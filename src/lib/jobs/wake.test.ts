import { describe, expect, it } from "vitest";
import { createMemoryWakeGate, createNoopWakeGate, floorDue, isGatedJob, WAKE_FLOOR_MIN } from "./wake";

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

describe("floorDue", () => {
  // T0 is 06:00:00Z. `clock("06:30:01")` reads a time on that day.
  const clock = (hms: string): number => new Date(`2026-12-17T${hms}.000Z`).getTime();

  it.each([
    ["never ran", null, "06:00:00", true],
    ["the :30 tick in the same slot", clock("06:00:02"), "06:30:01", false],
    ["the next :00 tick, under 60 minutes later", clock("06:00:02"), "07:00:01", true],
    ["a tick arriving early for the next slot", clock("06:00:02"), "06:59:58", true],
    ["an early arrival already served the slot", clock("06:59:58"), "07:30:00", false],
    ["a work run at :30 doesn't move the floor", clock("06:30:00"), "07:00:01", true],
    ["a late retry already served the slot", clock("07:03:00"), "07:30:00", false],
    ["outside the slack the slot hasn't turned", clock("06:00:00"), "06:54:00", false],
  ] as const)("%s", (_label, ranAt, now, expected) => {
    expect(floorDue(ranAt, clock(now))).toBe(expected);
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
    expect(await gate.shouldRun("notifications", at(30))).toMatchObject({ run: false });
    expect(await gate.shouldRun("notifications", at(WAKE_FLOOR_MIN))).toMatchObject({ run: true });
  });

  it("still takes the :00 tick when it arrives a moment sooner after the last run", async () => {
    // The 2026-12 bug: 59 min 59 s elapsed was refused and the floor run moved to :30.
    const gate = createMemoryWakeGate();
    await gate.shouldRun("notifications", new Date(T0.getTime() + 2_000));
    expect(await gate.shouldRun("notifications", new Date(at(60).getTime() + 1_000))).toMatchObject({
      run: true,
    });
  });

  it("lands every floor run on the :00 tick despite jitter", async () => {
    const gate = createMemoryWakeGate();
    const runMinutes: number[] = [];
    for (let tick = 0; tick < 48; tick++) {
      const jitterMs = tick % 4 < 2 ? 3_000 : -3_000;
      const now = new Date(at(tick * 30).getTime() + jitterMs);
      if ((await gate.shouldRun("notifications", now)).run) runMinutes.push(tick * 30);
    }
    expect(runMinutes).toHaveLength(24);
    expect(runMinutes.every((minute) => minute % 60 === 0)).toBe(true);
  });

  it("returns the floor to :00 after a work run at :30", async () => {
    const gate = createMemoryWakeGate();
    await gate.shouldRun("notifications", T0);
    await gate.schedule("notifications", at(30));
    const decision = await gate.shouldRun("notifications", at(30));
    expect(decision).toMatchObject({ run: true });
    await gate.settle("notifications", decision.marker, null);
    expect(await gate.shouldRun("notifications", at(60))).toMatchObject({ run: true });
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
