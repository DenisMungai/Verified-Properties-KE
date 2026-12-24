import "server-only";
import { hasOpenPendingPayments, pendingCardPayments } from "@/db/queries/jobs";
import { DAY_MS } from "@/lib/billing/constants";
import { closeStaleCardPayment, DECLINED_STATUSES, settleCardPayment } from "@/lib/card/settle-card";
import { Counter } from "./counter";
import type { JobDeps, JobResult } from "./types";

/**
 * Payments the webhook path left pending (prompt S9 decision 11). Every settle goes through the
 * S6 rules: a payment needs Paystack's Verify to say it succeeded. Nothing here confirms on its own
 * say-so.
 */

const MINUTE_MS = 60 * 1000;

export const CARD_VERIFY_AFTER_MS = 15 * MINUTE_MS;
/** A card attempt still open after this is closed once Verify still says it didn't succeed. */
export const CARD_STALE_AFTER_MS = DAY_MS;
/** Older pending payments are left to reconciliation's `stuck_pending` list. */
export const CHECK_WINDOW_MS = 3 * DAY_MS;

const CARD_BATCH = 10;

async function checkCards(deps: JobDeps, now: Date, counter: Counter): Promise<void> {
  const card = deps.card;
  if (!card) {
    counter.add("cardSkippedNotConfigured");
    return;
  }
  const t = now.getTime();
  const pending = await pendingCardPayments(deps.db, {
    since: new Date(t - CHECK_WINDOW_MS),
    startedBy: new Date(t - CARD_VERIFY_AFTER_MS),
    verifiedBefore: new Date(t - CARD_VERIFY_AFTER_MS),
    limit: deps.batchSize ?? CARD_BATCH,
  });
  await counter.each(pending, (p) => p.id, async (payment) => {
    const result = await settleCardPayment(card, payment.id, "job");
    counter.add(`card_${result.outcome}`);
    const stale = t - payment.createdAt.getTime() >= CARD_STALE_AFTER_MS;
    if (!stale || (result.outcome !== "declined" && result.outcome !== "not_ready")) return;
    // Paystack's "ongoing"/"pending" a day later means the payer never finished: treat as failed.
    const gatewayStatus = result.gatewayStatus;
    const closed = await closeStaleCardPayment(card, payment.id, DECLINED_STATUSES.has(gatewayStatus) ? gatewayStatus : "failed");
    counter.add(closed.outcome === "closed" ? `cardStaleClosed_${closed.status}` : `cardStale_${closed.outcome}`);
  });
}

/**
 * While any payment is still open the gate keeps waking this job on its normal cadence; once none
 * is, the marker clears and Postgres sleeps until the next checkout arms it again (prompt
 * `jobs-redis-wake-gate`). The thresholds themselves are unchanged — this only decides whether a
 * tick is worth a connection.
 */
async function nextWakeAt(deps: JobDeps, now: Date): Promise<Date | null> {
  const open = await hasOpenPendingPayments(deps.db, new Date(now.getTime() - CHECK_WINDOW_MS));
  return open ? now : null;
}

export async function runPaymentChecks(deps: JobDeps): Promise<JobResult> {
  const now = deps.now();
  const counter = new Counter("payment-checks");
  await checkCards(deps, now, counter);
  if (deps.wake) await deps.wake.gate.settle("payment-checks", deps.wake.marker, await nextWakeAt(deps, now));
  return { status: "ok", counts: counter.counts };
}
