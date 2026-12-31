/**
 * Shared setup for the dev and operator scripts (prompt S5 decision 11). They run with
 * `--conditions=react-server`, so the app's `server-only` modules load outside Next.js.
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { DbExecutor } from "../../src/db/executor";
import * as schema from "../../src/db/schema";
import { parseServerEnv, type ServerEnv } from "../../src/lib/env";

export { endpointOf, parseArgs, run } from "./cli";

export interface ScriptContext {
  env: ServerEnv;
  db: DbExecutor;
  close: () => Promise<void>;
}

export function openScriptContext(): ScriptContext {
  const env = parseServerEnv(process.env);
  const url = env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL;
  const pool = new Pool({ connectionString: url, max: 2 });
  const db = drizzle({ client: pool, schema }) as unknown as DbExecutor;
  return { env, db, close: () => pool.end() };
}
