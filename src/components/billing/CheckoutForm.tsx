"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Lock } from "lucide-react";
import { scheduleDowngradeAction, startCardPaymentAction } from "@/app/account/billing/actions";
import { FormAlert } from "@/components/forms/FormAlert";
import { Button } from "@/components/ui";
import { BILLING_PERIOD_DAYS } from "@/lib/billing/constants";
import type { PlanChangeKind } from "@/lib/billing/plan-change";
import { cn } from "@/lib/cn";
import { formatKes } from "@/lib/format";
import { listingLimitLine } from "./plan-copy";

export interface CheckoutPlanOption {
  code: string;
  name: string;
  listingLimit: number | null;
  /** Shown instead of the listing limit (the verification add-on has none). */
  summary?: string;
  kind: PlanChangeKind;
  /** What paying now costs; 0 for a scheduled downgrade. Display only: the server prices it. */
  payKes: number;
  line: string;
  isCurrent: boolean;
}

/**
 * Plan picker and payment (prompt S6 decisions 6, 15, 16). The browser sends a plan code only;
 * amounts shown here come from the server and are never sent back. Paying happens on Paystack's
 * hosted page, where the payer chooses M-Pesa or a card.
 */
export function CheckoutForm({
  options,
  defaultCode,
}: {
  options: CheckoutPlanOption[];
  defaultCode: string;
}) {
  const [code, setCode] = useState(defaultCode);
  const [error, setError] = useState<string | null>(null);
  const [redirecting, setRedirecting] = useState(false);
  const [pending, startTransition] = useTransition();

  const selected = options.find((option) => option.code === code) ?? options[0];
  const isDowngrade = selected.kind === "downgrade";
  const busy = pending || redirecting;

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      if (isDowngrade) {
        const result = await scheduleDowngradeAction({ planCode: selected.code });
        if (result && !result.ok) setError(result.error);
        return;
      }
      const result = await startCardPaymentAction({ planCode: selected.code });
      if (!result.ok) return setError(result.error);
      setRedirecting(true);
      window.location.assign(result.authorizationUrl);
    });
  }

  const submitLabel = isDowngrade ? "Schedule downgrade" : `Pay ${formatKes(selected.payKes)}`;

  return (
    <form onSubmit={submit} className="flex flex-col gap-6 rounded-lg border border-line bg-white p-4 md:p-5" noValidate>
      {error && <FormAlert state={{ formError: error }} />}

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-title">Choose a plan</legend>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {options.map((option) => {
            const id = `plan-${option.code}`;
            const checked = option.code === selected.code;
            return (
              <div key={option.code} className="relative">
                <input
                  type="radio"
                  id={id}
                  name="planCode"
                  value={option.code}
                  checked={checked}
                  onChange={() => setCode(option.code)}
                  className="peer sr-only"
                  aria-describedby={`${id}-line`}
                />
                <label
                  htmlFor={id}
                  className={cn(
                    "flex h-full cursor-pointer flex-col gap-2 rounded-lg border bg-white p-4 transition-colors hover:border-ink",
                    "peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-emerald-600",
                    checked ? "border-emerald-600 ring-2 ring-emerald-600" : "border-line-strong",
                  )}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="text-title">{option.name}</span>
                    {option.isCurrent && (
                      <span className="rounded-full bg-mint-50 px-3 py-1 text-micro font-semibold text-emerald-700">
                        Current plan
                      </span>
                    )}
                  </span>
                  <span className="text-small text-slate-600">{option.summary ?? listingLimitLine(option.listingLimit)}</span>
                  <span className="text-body font-semibold tabular">
                    {option.kind === "downgrade" ? "Nothing to pay now" : `${formatKes(option.payKes)} / 30 days`}
                  </span>
                  <span id={`${id}-line`} className="text-small text-emerald-700">
                    {option.line}
                  </span>
                </label>
              </div>
            );
          })}
        </div>
      </fieldset>

      {!isDowngrade && (
        <p className="flex items-start gap-2 text-small text-slate-700">
          <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-emerald-600" />
          You&rsquo;ll choose M-Pesa or a card on Paystack&rsquo;s secure page. We never see or store your M-Pesa PIN or
          card number.
        </p>
      )}

      <div className="flex flex-col gap-3 border-t border-line pt-6">
        <p className="text-small text-slate-700">
          {isDowngrade
            ? `${selected.name} starts when your current period ends. You keep your current plan until then.`
            : `You'll pay ${formatKes(selected.payKes)} through Paystack, by M-Pesa or card.`}
        </p>
        <Button type="submit" size="lg" loading={busy} className="w-full sm:w-auto sm:self-start">
          {submitLabel}
        </Button>
        <p className="text-micro text-slate-600">
          Plans renew manually every {BILLING_PERIOD_DAYS} days. See our{" "}
          <Link href="/subscription-policy" className="font-medium text-emerald-700 underline underline-offset-4 hover:no-underline">
            subscription and refund policy
          </Link>
          .
        </p>
      </div>
    </form>
  );
}
