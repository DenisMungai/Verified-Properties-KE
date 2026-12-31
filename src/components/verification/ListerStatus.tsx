import Link from "next/link";
import type { ReactNode } from "react";
import { Badge, VerifiedBadge, buttonClasses } from "@/components/ui";
import { formatKes, formatNairobiDate } from "@/lib/format";
import { RETENTION_NOTICE } from "@/lib/verification/retention";
import { DOCUMENT_LABELS, type DocumentType } from "@/lib/verification/rules";
import { viewBadge, type ListerView } from "@/lib/verification/view";
import { StartRereviewButton } from "./StartRereviewButton";

const CHECKOUT = (code: string) => `/account/billing/checkout?plan=${encodeURIComponent(code)}`;
const LISTING_CHECKOUT = "/account/billing/checkout";

function Panel({ title, badge, children }: { title: string; badge: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby="verification-status-heading" className="flex flex-col gap-4 rounded-lg bg-mint-50 p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="verification-status-heading" className="text-title text-emerald-700">
          {title}
        </h2>
        {badge}
      </div>
      {children}
    </section>
  );
}

function Reason({ label, reason }: { label: string; reason: string | null }) {
  if (!reason) return null;
  return (
    <div className="flex flex-col gap-1 rounded-sm border border-line bg-white p-3">
      <p className="text-micro font-semibold uppercase tracking-wide text-slate-600">{label}</p>
      <p className="whitespace-pre-line text-small text-ink">{reason}</p>
    </div>
  );
}

/** What gets checked, by lister type: shown before paying so nobody pays without knowing. */
function WhatWeCheck({ required }: { required: DocumentType[] }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-small font-semibold text-ink">You&apos;ll upload:</p>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-ink">
        {required.map((type) => (
          <li key={type}>
            {DOCUMENT_LABELS[type].label}
            <span className="block text-micro text-slate-600">{DOCUMENT_LABELS[type].hint}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StartAction({ listingPlanOk, planCode, label }: { listingPlanOk: boolean; planCode: string | null; label: string }) {
  if (!listingPlanOk) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-small text-warning-text">Verification needs an active listing plan. Choose or renew a plan first.</p>
        <Link href={LISTING_CHECKOUT} className={buttonClasses({ className: "self-start" })}>
          Choose a listing plan
        </Link>
      </div>
    );
  }
  if (!planCode) return <p className="text-small text-slate-700">Verification isn&apos;t available right now. Please check back later.</p>;
  return (
    <Link href={CHECKOUT(planCode)} className={buttonClasses({ className: "self-start" })}>
      {label}
    </Link>
  );
}

/** "Your current badge stays until …" while a re-review runs (S13 decision 10). */
function CurrentBadgeNote({ endsAt }: { endsAt: Date | null }) {
  if (!endsAt) return null;
  return <p className="text-small text-ink">Your current badge stays until {formatNairobiDate(endsAt)} while we check.</p>;
}

/** Free re-review when eligible; otherwise the paid route back (S13 decision 3). */
function RereviewOrRenew({ canRereview, listingPlanOk, planCode }: { canRereview: boolean; listingPlanOk: boolean; planCode: string | null }) {
  if (canRereview) return <StartRereviewButton />;
  return <StartAction listingPlanOk={listingPlanOk} planCode={planCode} label="Renew verification" />;
}

function RetentionNote() {
  return <p className="text-micro text-slate-600">{RETENTION_NOTICE}</p>;
}

type ViewOf<S extends ListerView["state"]> = Extract<ListerView, { state: S }>;

function uploadTitle(view: ViewOf<"upload">): string {
  if (view.changesReason) return "Update your documents";
  return view.currentEndsAt ? "Upload documents for your re-review" : "Upload your documents";
}

/** Why the lister is uploading: changes asked for, a re-review, or a first review after paying. */
function UploadIntro({ view }: { view: ViewOf<"upload"> }) {
  if (view.changesReason) return <Reason label="What our team asked for" reason={view.changesReason} />;
  if (view.currentEndsAt) {
    return <p className="text-small text-ink">Add up-to-date copies of each document below, then submit them for review.</p>;
  }
  return <p className="text-small text-ink">Payment received. Add each document below, then submit it for review.</p>;
}

function BadgeLiveBody({ view }: { view: ViewOf<"verified"> }) {
  return (
    <>
      <p className="text-small text-ink">
        Your review is valid until {formatNairobiDate(view.expiresAt)}. Keep your verification and listing plans paid to keep
        the badge.
      </p>
      {view.canRereview && (
        <>
          <p className="text-small text-ink">
            Your review ends on {formatNairobiDate(view.expiresAt)}. Start your re-review now; it&apos;s included in your plan,
            and your badge stays while we check.
          </p>
          <StartRereviewButton />
        </>
      )}
    </>
  );
}

/** Approved and in date, but a plan lapsed: renewing brings the badge back with no new review. */
function BadgePausedBody({ view, planCode }: { view: ViewOf<"verified">; planCode: string | null }) {
  return (
    <>
      <p className="text-small text-ink">
        Your review is valid until {formatNairobiDate(view.expiresAt)}, but a plan has lapsed, so the badge is hidden. Renew
        and it comes back straight away, with no new review.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        {planCode && (
          <Link href={CHECKOUT(planCode)} className={buttonClasses()}>
            Renew verification
          </Link>
        )}
        <Link href="/account/billing" className={buttonClasses({ variant: "secondary" })}>
          Check your plans
        </Link>
      </div>
    </>
  );
}

/** A declined re-review costs nothing and may leave the older review in force. */
function RereviewRejectedNote({ currentEndsAt }: { currentEndsAt: Date | null }) {
  return (
    <p className="text-small text-ink">
      {currentEndsAt
        ? `Your current review stays valid until ${formatNairobiDate(currentEndsAt)}. `
        : "Your previous review has ended. "}
      Re-reviews are included in your plan, so there was no fee to refund. You can try again with updated documents.
    </p>
  );
}

/** A declined paid review: the fee is credited or refunded (S12 decision on rejections). */
function RejectedFeeNote({ credit }: { credit: ViewOf<"rejected">["credit"] }) {
  return (
    <p className="text-small text-ink">
      {credit?.kind === "credited"
        ? `Your fee was credited to your listing plan: ${credit.note}.`
        : "Our billing team will contact you about refunding your fee."}
    </p>
  );
}

/**
 * The lister's verification status (prompt S12 decision 10), one state at a time. The badge wording
 * is fixed: "Profile verified" confirms the profile checks, never a licence or a property guarantee.
 */
export function ListerStatus({
  view,
  required,
  plan,
}: {
  view: ListerView;
  required: DocumentType[];
  plan: { code: string; priceKes: number } | null;
}) {
  const pill = viewBadge(view);
  const badge = view.state === "verified" && view.badgeLive ? <VerifiedBadge /> : <Badge tone={pill.tone}>{pill.label}</Badge>;
  const price = plan ? `${formatKes(plan.priceKes)} / 30 days` : null;
  const planCode = plan?.code ?? null;

  switch (view.state) {
    case "not_started":
      return (
        <Panel title={view.reapply ? "Verify your profile again" : "Get the verified badge"} badge={badge}>
          <p className="text-small text-ink">
            An admin checks your documents. Once approved, your listings show &ldquo;Profile verified&rdquo;, rank first in search and
            go live without pre-review, and every visitor can call, WhatsApp or email you without signing in.{price ? ` Verification costs ${price}.` : ""} Paying alone
            never makes anyone verified.
          </p>
          <WhatWeCheck required={required} />
          <StartAction listingPlanOk={view.listingPlanOk} planCode={planCode} label="Start verification" />
        </Panel>
      );
    case "awaiting_payment":
      return (
        <Panel title="Finish paying for verification" badge={badge}>
          <p className="text-small text-ink">
            Your review starts as soon as the payment is confirmed. If you&apos;ve just paid, this page updates within a minute.
          </p>
          <StartAction listingPlanOk={view.listingPlanOk} planCode={planCode} label="Pay for verification" />
        </Panel>
      );
    case "upload":
      return (
        <Panel title={uploadTitle(view)} badge={badge}>
          <UploadIntro view={view} />
          <CurrentBadgeNote endsAt={view.currentEndsAt} />
          <RetentionNote />
        </Panel>
      );
    case "under_review":
      return (
        <Panel title="Your documents are under review" badge={badge}>
          <p className="text-small text-ink">
            {view.submittedAt ? `Submitted on ${formatNairobiDate(view.submittedAt)}. ` : ""}We usually decide within 2 working days and
            will email you when we do.
          </p>
          <CurrentBadgeNote endsAt={view.currentEndsAt} />
        </Panel>
      );
    case "verified":
      return (
        <Panel title={view.badgeLive ? "Your profile is verified" : "Your badge is paused"} badge={badge}>
          {view.badgeLive ? <BadgeLiveBody view={view} /> : <BadgePausedBody view={view} planCode={planCode} />}
        </Panel>
      );
    case "expired":
      return (
        <Panel title="Your verification review has ended" badge={badge}>
          <p className="text-small text-ink">
            Your review ended on {formatNairobiDate(view.endedAt)}, so the &ldquo;Profile verified&rdquo; badge is no longer shown.{" "}
            {view.canRereview
              ? "Start a re-review with up-to-date documents. It's included in your verification plan."
              : "Renew your verification plan, then upload up-to-date documents for a new review."}
          </p>
          <WhatWeCheck required={required} />
          <RereviewOrRenew canRereview={view.canRereview} listingPlanOk={view.listingPlanOk} planCode={planCode} />
        </Panel>
      );
    case "rejected":
      if (view.rereview) {
        return (
          <Panel title="Your re-review wasn't approved" badge={badge}>
            <Reason label="Reason" reason={view.reason} />
            <RereviewRejectedNote currentEndsAt={view.currentEndsAt} />
            <WhatWeCheck required={required} />
            <RereviewOrRenew canRereview={view.canRereview} listingPlanOk={view.listingPlanOk} planCode={planCode} />
          </Panel>
        );
      }
      return (
        <Panel title="Your verification wasn't approved" badge={badge}>
          <Reason label="Reason" reason={view.reason} />
          <RejectedFeeNote credit={view.credit} />
          <WhatWeCheck required={required} />
          <StartAction listingPlanOk={view.listingPlanOk} planCode={planCode} label="Apply again" />
        </Panel>
      );
    case "suspended":
      return (
        <Panel title="Your verification is suspended" badge={badge}>
          <Reason label="Reason" reason={view.reason} />
          <p className="text-small text-ink">Your badge is hidden. Contact support if you think this is a mistake.</p>
        </Panel>
      );
  }
}
