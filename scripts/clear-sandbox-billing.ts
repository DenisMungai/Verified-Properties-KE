/**
 * Operator-only, go-live: clear the billing rows that never involved real money
 * (`prompts/go-live-clear-sandbox-billing.md`). A dry run unless `--apply` is given.
 *
 *   npm run billing:clear-sandbox -- --cutoff 2026-12-31T21:00:00Z --actor <admin email>
 *   PowerShell, to apply:
 *     $env:CLEAR_CONFIRM="<endpoint>"; npm run billing:clear-sandbox -- --cutoff … --actor … --apply --expect <counts>
 *
 * <endpoint> is the database host's first label, printed first by every run, and <counts> is the
 * `--expect` value the dry run prints. Uses DATABASE_URL_UNPOOLED (or DATABASE_URL). Prints
 * counts, ids, masked emails and agency slugs only.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { DbExecutor } from "../src/db/executor";
import {
  appendOnlyTriggersEnabled,
  applySandboxClear,
  archiveSchemaFor,
  CLEARED_TABLES,
  countBeforeCutoff,
  findSandboxRows,
  formatCounts,
  parseExpectedCounts,
  type SandboxInventory,
} from "../src/db/sandbox-clear";
import { userRoles, users } from "../src/db/schema";
import { endpointOf, openScriptContext, parseArgs, run } from "./lib/script";

const NAME = "billing:clear-sandbox";

async function main(): Promise<number> {
  const { flags } = parseArgs(process.argv.slice(2));
  const apply = flags.apply === "true";

  if (process.env.NODE_ENV === "production") return fail("Refusing to run with NODE_ENV=production.");
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  const endpoint = url ? endpointOf(url) : null;
  if (!url || !endpoint) return fail("DATABASE_URL_UNPOOLED or DATABASE_URL must be a valid connection string.");
  console.info(`Target endpoint: ${endpoint}`);

  const cutoff = new Date(flags.cutoff ?? "");
  if (!flags.cutoff || Number.isNaN(cutoff.getTime())) return fail("--cutoff must be an ISO instant, e.g. 2026-12-31T21:00:00Z.");
  if (cutoff.getTime() > Date.now()) return fail("--cutoff is in the future.");
  if (!flags.actor || flags.actor === "true") return fail("--actor must be the email of a platform_admin or billing_admin.");

  const ctx = openScriptContext();
  try {
    const archiveSchema = archiveSchemaFor(cutoff);
    console.info(`Cut-off: ${cutoff.toISOString()}  Archive schema: ${archiveSchema}`);

    const inventory = await findSandboxRows(ctx.db, cutoff);
    printInventory(inventory);
    if (inventory.blockers.length > 0) {
      for (const blocker of inventory.blockers) console.error(`Blocker: ${blocker}`);
      return fail("Refusing: resolve the blockers above first.");
    }
    const actorUserId = await findBillingAdmin(ctx.db, flags.actor);
    if (!actorUserId) return fail("--actor is not a platform_admin or billing_admin.");

    if (!apply) {
      console.info("Dry run: nothing written. Check every card reference above in Paystack's Live mode first.");
      console.info("To apply:");
      console.info(
        `  $env:CLEAR_CONFIRM="${endpoint}"; npm run ${NAME} -- --cutoff ${cutoff.toISOString()} ` +
          `--actor ${flags.actor} --apply --expect ${formatCounts(inventory.counts)}`,
      );
      return 0;
    }

    if (process.env.CLEAR_CONFIRM !== endpoint) {
      return fail(process.env.CLEAR_CONFIRM ? `Refusing: CLEAR_CONFIRM does not match ${endpoint}.` : "Refusing: CLEAR_CONFIRM is not set.");
    }
    const expected = parseExpectedCounts(flags.expect ?? "");
    if (!expected) return fail(`--expect must list every table, as the dry run prints: ${CLEARED_TABLES.join("=n,")}=n`);

    const db = ctx.db;
    const result = await db.transaction((tx) =>
      applySandboxClear(tx as unknown as DbExecutor, { cutoff, expected, actorUserId, archiveSchema, now: new Date() }),
    );
    console.info(`Cleared: ${formatCounts(result.counts)}; paused listings: ${result.pausedListings}`);

    const triggersOn = await appendOnlyTriggersEnabled(db);
    const left = await countBeforeCutoff(db, cutoff);
    console.info(`Left before the cut-off: ${formatCounts(left)}`);
    if (!triggersOn) return fail("THE APPEND-ONLY TRIGGERS ARE NOT ENABLED. Re-enable them now (see the prompt).");
    if (CLEARED_TABLES.some((table) => left[table] > 0)) return fail("Rows before the cut-off remain.");
    console.info("Done: append-only triggers are enabled.");
    return 0;
  } finally {
    await ctx.close();
  }
}

async function findBillingAdmin(db: DbExecutor, email: string): Promise<string | null> {
  const [found] = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .where(and(eq(sql`lower(${users.email})`, email.trim().toLowerCase()), inArray(userRoles.role, ["platform_admin", "billing_admin"])))
    .limit(1);
  return found?.id ?? null;
}

function printInventory(inventory: SandboxInventory): void {
  console.table(CLEARED_TABLES.map((table) => ({ table, clear: inventory.counts[table], keep: inventory.kept[table] })));
  if (inventory.subscriptions.length > 0) {
    console.table(
      inventory.subscriptions.map((sub) => ({
        subscription: sub.id,
        kind: sub.kind,
        plan: sub.planCode,
        status: sub.status,
        owner: sub.owner,
        pauses: sub.keptPlan ? "0 (kept plan)" : sub.publishedListings,
      })),
    );
  }
  console.info(
    inventory.cardReferences.length > 0
      ? `Card payments to check in Paystack (Live): ${inventory.cardReferences.join(", ")}`
      : "Card payments to check in Paystack (Live): none",
  );
}

function fail(message: string): number {
  console.error(message);
  return 1;
}

run(NAME, main);
