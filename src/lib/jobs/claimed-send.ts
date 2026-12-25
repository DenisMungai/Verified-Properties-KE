import "server-only";
import { isEmailUnavailable } from "@/lib/email/send";
import { errorName } from "@/lib/log";
import type { JobName } from "./types";

/**
 * Claim-send-record, with one rule (prompt `reminder-email-attempt-guard`): an attempt is spent
 * only when a message reached Resend and Resend took responsibility for it. When email cannot be
 * sent at all, the row is never claimed — or, if the refusal came mid-send, the claim is released —
 * so the retry budget survives the configuration fault that caused it.
 */

export type SendStatus = "sent" | "failed" | "skipped";

/** `unavailable` means nothing was sent and nothing could have been. */
export type SendOutcome = { status: SendStatus; error?: string } | { status: "unavailable" };

export type ClaimedResult = SendStatus | "unavailable" | "already_handled";

export interface ClaimedSend {
  claim: () => Promise<boolean>;
  /** Undoes the claim without spending an attempt. Only ever called when nothing was sent. */
  release: () => Promise<void>;
  finish: (outcome: { status: SendStatus; error?: string }) => Promise<void>;
  send: () => Promise<SendOutcome>;
}

/** Whether email can be sent at all during one run. Closed by the first refusal it sees. */
export class EmailGate {
  private available: boolean;

  constructor(
    private readonly job: JobName,
    ready: boolean,
  ) {
    this.available = ready;
    if (!ready) {
      console.warn(`[jobs] ${job} email is not configured: nothing claimed, attempts kept for a later run`);
    }
  }

  get usable(): boolean {
    return this.available;
  }

  /** True when `error` means nothing was sent; that also closes the gate for the rest of the run. */
  closeOn(error: unknown): boolean {
    if (!isEmailUnavailable(error)) return false;
    this.close(errorName(error));
    return true;
  }

  close(reason = "unavailable"): void {
    if (this.available) {
      console.warn(`[jobs] ${this.job} email unavailable (${reason}): no attempt spent, remaining sends skipped this run`);
    }
    this.available = false;
  }
}

/** `gate` is null for a channel email cannot affect, such as SMS. */
export async function deliverClaimed(gate: EmailGate | null, ops: ClaimedSend): Promise<ClaimedResult> {
  if (gate && !gate.usable) return "unavailable";
  if (!(await ops.claim())) return "already_handled";
  let outcome: SendOutcome;
  try {
    outcome = await ops.send();
  } catch (error) {
    outcome = gate?.closeOn(error) ? { status: "unavailable" } : { status: "failed", error: errorName(error) };
  }
  if (outcome.status === "unavailable") {
    gate?.close();
    await ops.release();
    return "unavailable";
  }
  await ops.finish(outcome);
  return outcome.status;
}
