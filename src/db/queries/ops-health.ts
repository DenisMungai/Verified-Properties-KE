import "server-only";
import { sql } from "drizzle-orm";
import type { DbExecutor } from "@/db/executor";
import type { JobHealth } from "@/lib/monitoring/rules";
import { JOB_NAMES, type JobName } from "@/lib/jobs/types";
import { jobOverview } from "./job-runs";

/** Reads for the ops health check (prompt S21 decision 3). Counts and timestamps only. */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Database reachable: one trivial query. */
export async function pingDatabase(db: DbExecutor): Promise<void> {
  await db.execute(sql`select 1`);
}

export async function readJobHealth(db: DbExecutor, now: Date): Promise<ReadonlyMap<JobName, JobHealth>> {
  const overview = await jobOverview(db, new Date(now.getTime() - DAY_MS));
  return new Map(
    JOB_NAMES.map((job) => {
      const latest = overview.latest.get(job);
      return [job, { lastFinished: overview.lastFinished.get(job), hasRun: Boolean(latest), latestStatus: latest?.status }];
    }),
  );
}

