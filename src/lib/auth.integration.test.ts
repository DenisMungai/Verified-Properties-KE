import { inArray, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbExecutor } from "@/db/executor";
import { hasPasswordLogin } from "@/db/queries/accounts";
import { getListerProfile, saveListerProfile } from "@/db/queries/lister-profiles";
import { getUserRoles } from "@/db/queries/roles";
import * as schema from "@/db/schema";
import { grantOperatorRole } from "@/lib/admin-grant";
import { createAuth, type Auth } from "@/lib/auth-config";
import type { EmailMessage } from "@/lib/email/send";
import { listerProfileSchema } from "@/lib/validation/profile";

/**
 * Real Better Auth flows against the Neon test branch (TEST_DATABASE_URL). Users are created with a
 * unique email prefix and deleted afterwards (sessions, accounts, roles and profiles cascade).
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("auth and accounts (integration)", { timeout: 60_000 }, () => {
  const pool = new Pool({ connectionString: url, max: 3 });
  const db = drizzle({ client: pool, schema }) as unknown as DbExecutor;
  const prefix = `it-${Date.now()}-`;
  const outbox: EmailMessage[] = [];
  let auth: Auth;

  const emailFor = (name: string) => `${prefix}${name}@example.test`;
  const lastLinkTo = (to: string) => {
    const message = [...outbox].reverse().find((m) => m.to === to);
    return message ? /https?:\/\/\S+/.exec(message.text)?.[0] : undefined;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
  const errorCode = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return "NO_ERROR";
    } catch (error) {
      return (error as { body?: { code?: string } }).body?.code ?? "UNKNOWN";
    }
  };

  async function signUp(name: string, password = "correct-horse-battery") {
    const email = emailFor(name);
    await auth.api.signUpEmail({ body: { name: `Test ${name}`, email, password } });
    await settle();
    return email;
  }

  async function verify(email: string) {
    const link = lastLinkTo(email);
    if (!link) throw new Error("no verification email captured");
    const token = new URL(link).searchParams.get("token")!;
    await auth.api.verifyEmail({ query: { token } });
  }

  async function userIdFor(email: string) {
    const [row] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(inArray(schema.users.email, [email]));
    return row.id;
  }

  beforeAll(() => {
    auth = createAuth({
      db,
      secret: "integration-test-secret-integration-test-secret",
      baseURL: "http://localhost:3000",
      production: false,
      sendEmail: async (message) => {
        outbox.push(message);
      },
    });
  });

  afterAll(async () => {
    const ids = (
      await db.select({ id: schema.users.id }).from(schema.users).where(like(schema.users.email, `${prefix}%`))
    ).map((r) => r.id);
    if (ids.length > 0) {
      await db.delete(schema.verifications).where(inArray(schema.verifications.value, ids));
      await db.delete(schema.users).where(inArray(schema.users.id, ids));
    }
    await pool.end();
  });

  it("grants only buyer_tenant at sign-up, even when the body forges a role", async () => {
    const email = emailFor("forger");
    const forged = { name: "Forger", email, password: "correct-horse-battery", role: "platform_admin" };
    await errorCode(auth.api.signUpEmail({ body: forged as never }));
    await settle();
    const [row] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(inArray(schema.users.email, [email]));
    if (row) expect(await getUserRoles(db, row.id)).toEqual(["buyer_tenant"]);
  });

  it("signs in straight away; the verification email still goes out and the link still works", async () => {
    const email = await signUp("verify");
    expect(lastLinkTo(email)).toContain("/api/auth/verify-email?token=");
    expect(await getUserRoles(db, await userIdFor(email))).toEqual(["buyer_tenant"]);

    const result = await auth.api.signInEmail({ body: { email, password: "correct-horse-battery" } });
    expect(result.user.email).toBe(email);

    const verifiedAt = async () =>
      (await db.select({ v: schema.users.emailVerified }).from(schema.users).where(inArray(schema.users.email, [email])))[0].v;
    expect(await verifiedAt()).toBe(false);
    await verify(email);
    expect(await verifiedAt()).toBe(true);
  });

  it("names a duplicate sign-up but keeps wrong-password responses generic", async () => {
    const email = await signUp("dupe");
    expect(await errorCode(auth.api.signUpEmail({ body: { name: "Again", email, password: "another-password-1" } }))).toBe(
      "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
    );
    const wrong = await errorCode(auth.api.signInEmail({ body: { email, password: "wrong-password-1" } }));
    const unknown = await errorCode(
      auth.api.signInEmail({ body: { email: emailFor("nobody"), password: "wrong-password-1" } }),
    );
    expect(wrong).toBe("INVALID_EMAIL_OR_PASSWORD");
    expect(unknown).toBe(wrong);
  });

  it("accepts a password-reset token exactly once", async () => {
    const email = await signUp("reset");
    await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
    await settle();
    const link = lastLinkTo(email);
    expect(link).toMatch(/\/api\/auth\/reset-password\/[^/?]+\?callbackURL=/);
    const token = new URL(link!).pathname.split("/").pop()!;

    await auth.api.resetPassword({ body: { token, newPassword: "brand-new-password-1" } });
    expect(await errorCode(auth.api.resetPassword({ body: { token, newPassword: "another-new-password-2" } }))).toBe(
      "INVALID_TOKEN",
    );
    const signedIn = await auth.api.signInEmail({ body: { email, password: "brand-new-password-1" } });
    expect(signedIn.user.email).toBe(email);
  });

  it("saves a lister profile and its role together, ignoring forged fields", async () => {
    const email = await signUp("lister");
    const userId = await userIdFor(email);
    const input = listerProfileSchema.parse({
      listerType: "agent",
      displayName: "Amani Homes",
      phone: "0712 345 678",
      publicEmail: "",
      bio: "",
      role: "platform_admin",
    });

    await (db as unknown as { transaction: (fn: (tx: DbExecutor) => Promise<void>) => Promise<void> }).transaction(
      async (tx) => {
        await saveListerProfile(tx, userId, input);
      },
    );
    expect((await getListerProfile(db, userId))?.phone).toBe("+254712345678");
    expect((await getUserRoles(db, userId)).sort()).toEqual(["agent", "buyer_tenant"]);

    await saveListerProfile(db, userId, { ...input, listerType: "developer" });
    expect((await getUserRoles(db, userId)).sort()).toEqual(["buyer_tenant", "owner"]);
  });

  it("tells password accounts from Google-only ones", async () => {
    const email = await signUp("password-login");
    const userId = await userIdFor(email);
    expect(await hasPasswordLogin(db, userId)).toBe(true);

    // A Google-only user has one account row, for google, and no credential row.
    await db.delete(schema.accounts).where(inArray(schema.accounts.userId, [userId]));
    await db.insert(schema.accounts).values({ id: `${prefix}google-acct`, userId, accountId: `${prefix}sub`, providerId: "google" });
    expect(await hasPasswordLogin(db, userId)).toBe(false);
  });

  it("starts Google sign-in with our callback, the basic scopes and the account chooser", async () => {
    const withGoogle = createAuth({
      db,
      secret: "integration-test-secret-integration-test-secret",
      baseURL: "http://localhost:3000",
      production: false,
      sendEmail: async () => {},
      google: { clientId: "test-client-id", clientSecret: "test-client-secret" },
    });
    const marker = `/${prefix}google-start`;
    const result = await withGoogle.api.signInSocial({
      body: { provider: "google", disableRedirect: true, callbackURL: marker, errorCallbackURL: "/sign-in" },
    });
    const url = new URL(result.url!);
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("client_id")).toBe("test-client-id");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/auth/callback/google");
    expect(url.searchParams.get("scope")?.split(" ").sort()).toEqual(["email", "openid", "profile"]);
    expect(url.searchParams.get("prompt")).toBe("select_account");
    expect(url.searchParams.get("state")).toBeTruthy();
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    await db.delete(schema.verifications).where(like(schema.verifications.value, `%${prefix}%`));
  });

  it("grants operator roles only to verified accounts, idempotently", async () => {
    const unverified = await signUp("op-unverified");
    expect((await grantOperatorRole(db, unverified, "platform_admin")).status).toBe("email-not-verified");

    const email = await signUp("op");
    await verify(email);
    expect((await grantOperatorRole(db, email, "agent")).status).toBe("invalid-role");
    expect((await grantOperatorRole(db, emailFor("missing"), "platform_admin")).status).toBe("no-such-user");
    expect((await grantOperatorRole(db, email.toUpperCase(), "platform_admin")).status).toBe("granted");
    expect((await grantOperatorRole(db, email, "platform_admin")).status).toBe("already-had-role");
    expect((await getUserRoles(db, await userIdFor(email))).sort()).toEqual(["buyer_tenant", "platform_admin"]);
  });
});
