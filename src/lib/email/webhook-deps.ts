import "server-only";
import { Resend } from "resend";
import { getDb } from "@/db";
import { getServerEnv } from "@/lib/env";
import { senderDomain, type EmailWebhookDeps } from "./webhook";

let verifier: { key: string; secret: string; verify: EmailWebhookDeps["verify"] } | undefined;

/**
 * Deps for the Resend webhook, or null (the route answers 404) without a signing secret. The SDK's
 * verifier uses only the secret, but its client will not construct without an API key; with no key
 * no mail is sent, so there is nothing to bounce either.
 */
export function getEmailWebhookDeps(): EmailWebhookDeps | null {
  const env = getServerEnv();
  const secret = env.RESEND_WEBHOOK_SECRET;
  const key = env.RESEND_API_KEY;
  if (!secret || !key) return null;
  if (verifier?.key !== key || verifier.secret !== secret) {
    const resend = new Resend(key);
    verifier = {
      key,
      secret,
      verify: (payload, headers) => resend.webhooks.verify({ payload, headers, webhookSecret: secret }),
    };
  }
  return { db: getDb(), ourDomain: senderDomain(env.EMAIL_FROM), verify: verifier.verify };
}
