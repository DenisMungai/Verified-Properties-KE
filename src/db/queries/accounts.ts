import { and, eq } from "drizzle-orm";
import type { DbExecutor } from "@/db/executor";
import { accounts } from "@/db/schema";

/** Better Auth's provider id for email and password sign-in. */
export const PASSWORD_PROVIDER_ID = "credential";

/** Whether the user can sign in with a password, as opposed to Google only (prompt google-sign-in). */
export async function hasPasswordLogin(db: DbExecutor, userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, PASSWORD_PROVIDER_ID)))
    .limit(1);
  return rows.length > 0;
}
