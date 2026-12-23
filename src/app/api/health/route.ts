import { connection } from "next/server";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Public uptime check (prompt S21 decision 2): the site answers. Returns only `{ status }`: no
 * version, region, timings or error text.
 *
 * It does not touch the database. UptimeRobot calls it every 5 minutes, and a query that often
 * never left Neon the 5 idle minutes it needs to scale to zero, so the compute ran all month and
 * used up the Free plan's 100 CU-hours. The ops route (`/api/health/ops/<token>`) checks the
 * database.
 */
export async function GET(): Promise<Response> {
  await connection();
  return Response.json({ status: "ok" }, { headers: NO_STORE });
}
