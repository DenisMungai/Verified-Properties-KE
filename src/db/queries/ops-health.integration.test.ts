import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DbExecutor } from "@/db/executor";
import * as schema from "@/db/schema";
import { pingDatabase } from "./ops-health";

/**
 * The ops health reads (prompt S21 requirement 3) against the Neon test branch
 * (TEST_DATABASE_URL). Each test runs in a transaction that is rolled back.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("ops health reads (integration)", { timeout: 60_000 }, () => {
  const client = new Client({ connectionString: url });
  const db = drizzle({ client, schema }) as unknown as DbExecutor;

  beforeAll(async () => {
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  beforeEach(async () => {
    await client.query("BEGIN");
    const plan = await one<{ id: string }>(
      `insert into plans (code, name, kind, price_kes, listing_limit) values ('t_ops_starter', 'Ops', 'listing', 2, 3) returning id`,
    );
    await client.query(`insert into users (id, name, email) values ('t-ops-user', 'Ops', 't-ops-user@ops.test')`);
    const sub = await one<{ id: string }>(
      `insert into subscriptions (owner_user_id, kind, plan_id) values ('t-ops-user', 'listing', $1) returning id`,
      [plan.id],
    );
    await one<{ id: string }>(`insert into invoices (subscription_id, plan_id, amount_kes) values ($1, $2, 2) returning id`, [
      sub.id,
      plan.id,
    ]);
  });
  afterEach(async () => {
    await client.query("ROLLBACK");
  });

  const one = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> =>
    (await client.query<T>(sql, params)).rows[0];

  it("answers the database ping", async () => {
    await expect(pingDatabase(db)).resolves.toBeUndefined();
  });
});
