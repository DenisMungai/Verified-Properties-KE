/**
 * e2e only (prompt `e2e-journey-open-invoice`): opens a lister's invoice for a plan with the exact
 * code the checkout's Pay button runs before it calls Paystack (`resolvePurchase`, then
 * `preparePlanInvoice`). The e2e server has no Paystack key, so checkout shows no button; the
 * journey records the invoice as a billing admin instead.
 *
 *   node --conditions=react-server --import tsx e2e/support/open-invoice.ts <email> <plan code>
 *
 * Run it through `openInvoice()` in `./scripts`, which passes the guarded e2e environment. It
 * refuses any database but the e2e one. Prints one JSON line: {"invoiceNumber":…,"amountKes":…}.
 */
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { DbExecutor } from "../../src/db/executor";
import * as schema from "../../src/db/schema";
import { preparePlanInvoice, resolvePurchase } from "../../src/lib/billing/prepare-invoice";

function e2eUrl(): string | null {
  const url = process.env.DATABASE_URL_UNPOOLED;
  const e2e = process.env.E2E_DATABASE_URL_UNPOOLED;
  return url && e2e && url === e2e ? url : null;
}

async function main(): Promise<number> {
  const [email, planCode] = process.argv.slice(2);
  if (!email || !planCode) {
    console.error("Usage: open-invoice.ts <email> <plan code>");
    return 1;
  }
  const url = e2eUrl();
  if (!url) {
    console.error("Refusing to run: DATABASE_URL_UNPOOLED must be the e2e database (E2E_DATABASE_URL_UNPOOLED).");
    return 1;
  }

  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const db = drizzle({ client: pool, schema }) as unknown as DbExecutor;
    const [user] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).limit(1);
    if (!user) {
      console.error("open-invoice: no_user");
      return 1;
    }
    const now = new Date();
    const purchase = await resolvePurchase(db, user.id, planCode, now);
    if (!purchase.ok) {
      console.error(`open-invoice: ${purchase.code}`);
      return 1;
    }
    const prepared = await preparePlanInvoice(
      { withTransaction: (fn) => db.transaction((tx) => fn(tx as unknown as DbExecutor)), now: () => now },
      purchase.pool,
      purchase.plan,
    );
    if (!prepared.ok) {
      console.error(`open-invoice: ${prepared.code}`);
      return 1;
    }
    console.log(JSON.stringify({ invoiceNumber: prepared.invoice.invoiceNumber, amountKes: prepared.invoice.amountKes }));
    return 0;
  } finally {
    await pool.end();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error("open-invoice failed:", error instanceof Error ? error.message : "unknown error");
    process.exit(1);
  },
);
