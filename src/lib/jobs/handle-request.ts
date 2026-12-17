import "server-only";
import { errorName } from "@/lib/log";
import { runJob } from "./registry";
import { verifyQstashSignature, type SigningKeys } from "./signature";
import { isJobName, type JobDeps, type JobName } from "./types";
import { getWakeGate, isGatedJob, type WakeGate } from "./wake";

/** The route reads this to tell a gated skip from a real run. */
export const GATE_HEADER = "x-vpk-job-gate";

function skipped(name: JobName): Response {
  console.info(`[jobs] ${name} skipped: nothing due`);
  return Response.json({ job: name, status: "skipped", reason: "not_due" }, { status: 200, headers: { [GATE_HEADER]: "skipped" } });
}

/**
 * `/api/jobs/[job]` (prompt S9 decisions 2–3), kept out of the route file so tests can call it.
 * Order: known job name, signing keys present, valid signature over the raw body, then run. The
 * body is verified, never parsed: a signed request can't steer what a job does.
 * - 200 with the summary when the job finished, even if some items failed (retried next run)
 * - 200 `skipped` when the wake gate says nothing is due, so Postgres is never opened and QStash
 *   doesn't retry (prompt `jobs-redis-wake-gate`)
 * - 500 only when the job couldn't run, so QStash retries with backoff
 */
export async function handleJobRequest(
  request: Request,
  name: string,
  { keys, deps, gate }: { keys: SigningKeys | null; deps: () => JobDeps; gate?: WakeGate },
): Promise<Response> {
  if (!isJobName(name)) return Response.json({ error: "not_found" }, { status: 404 });

  const body = await request.text();
  const check = await verifyQstashSignature(keys, request.headers.get("upstash-signature"), body);
  if (check === "not_configured") {
    console.error("[jobs] signing keys not configured");
    return Response.json({ error: "jobs_not_configured" }, { status: 503 });
  }
  if (check === "invalid") {
    console.warn(`[jobs] ${name} rejected: invalid signature`);
    return Response.json({ error: "invalid_signature" }, { status: 401 });
  }

  try {
    const jobDeps = deps();
    // Only after the signature check, and before `runJob` writes its `job_runs` row.
    if (isGatedJob(name)) {
      const wakeGate = gate ?? getWakeGate();
      const { run, marker } = await wakeGate.shouldRun(name, jobDeps.now());
      if (!run) return skipped(name);
      return Response.json(await runJob(name, { ...jobDeps, wake: { gate: wakeGate, marker } }));
    }
    return Response.json(await runJob(name, jobDeps));
  } catch (error) {
    console.error(`[jobs] ${name} failed error=${errorName(error)}`);
    return Response.json({ error: "job_failed" }, { status: 500 });
  }
}
