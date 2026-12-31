import { handleEmailWebhook } from "@/lib/email/webhook";
import { getEmailWebhookDeps } from "@/lib/email/webhook-deps";

/**
 * Resend webhook for hard bounces and spam complaints (prompt `resend-bounce-complaint-webhooks`):
 * signature on the raw body, our sender only, recorded once per delivery, then 200.
 */
export async function POST(request: Request): Promise<Response> {
  const result = await handleEmailWebhook(getEmailWebhookDeps(), request);
  return new Response(null, { status: result.status });
}
