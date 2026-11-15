import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense, cache } from "react";
import { Heart, Phone, Plus, UserRound } from "lucide-react";
import { ComparisonPanel, EngagementCards } from "@/components/account/ListerStats";
import { PageHeading } from "@/components/account/PageHeading";
import { FormAlert } from "@/components/forms/FormAlert";
import { ListingImage } from "@/components/listings/ListingImage";
import { planUsageSummary } from "@/components/listings/PlanUsagePanel";
import { listingHref } from "@/components/search/PropertyCard";
import { Badge, EmptyState, Skeleton, VerifiedBadge, buttonClasses } from "@/components/ui";
import { getDb } from "@/db";
import { getListingPlanUsage, type ListingPlanUsage } from "@/db/queries/billing";
import { getListerProfile } from "@/db/queries/lister-profiles";
import { savedListings } from "@/db/queries/public-listings";
import { remainingSlots } from "@/lib/billing/entitlements";
import { firstName } from "@/lib/email/templates";
import { formatKes } from "@/lib/format";
import { greetingFor } from "@/lib/greeting";
import { displayKenyanPhone } from "@/lib/kenya";
import { LISTER_ROLES, LISTER_TYPE_LABELS, hasAnyRole } from "@/lib/roles";
import { RENT_SUFFIX, cardImageAlt } from "@/lib/search/card";
import { SEARCH_PATH } from "@/lib/search/params";
import { requireUser } from "@/lib/session";
import { publicImageBaseUrl } from "@/lib/storage";
import { loadListerStats } from "@/lib/stats/load";
import { loadListerVerification } from "@/lib/verification/load";
import { viewBadge, type ListerView } from "@/lib/verification/view";
import type { SearchParams } from "@/lib/search-params";

export const metadata: Metadata = { title: "Your account" };

/** One read per request, shared by the stat cards, the comparison panel and the profile badge. */
const getStats = cache((userId: string) => loadListerStats(getDb(), userId, new Date()));
const getVerificationView = cache(async (userId: string): Promise<ListerView | null> => {
  const data = await loadListerVerification(getDb(), userId, new Date());
  return data?.view ?? null;
});

async function StatCards({ userId }: { userId: string }) {
  const [stats, verification] = await Promise.all([getStats(userId), getVerificationView(userId)]);
  return <EngagementCards stats={stats} verification={verification} />;
}

async function SinceVerified({ userId }: { userId: string }) {
  const stats = await getStats(userId);
  if (stats.comparison.kind === "none") return null;
  return (
    <div className="mb-4">
      <ComparisonPanel comparison={stats.comparison} />
    </div>
  );
}

/** The derived badge (S2 view), never a stored flag; "Profile verified" only while it's live. */
async function ProfileBadge({ userId }: { userId: string }) {
  const view = await getVerificationView(userId);
  if (view?.state === "verified" && view.badgeLive) return <VerifiedBadge />;
  const pill = view ? viewBadge(view) : { label: "Not verified", tone: "neutral" as const };
  return <Badge tone={pill.tone}>{pill.label}</Badge>;
}

/** Design "01 — Lister Dashboard" stat card. */
function ActiveListingsCard({ usage }: { usage: ListingPlanUsage }) {
  const { headline, detail } = planUsageSummary(usage);
  const hasPlan = usage.limit !== null;
  return (
    <section aria-labelledby="active-listings-heading" className="flex flex-col gap-2 rounded-lg border border-line bg-white p-5">
      <h2 id="active-listings-heading" className="text-small font-medium text-slate-700">
        Active listings
      </h2>
      <p className="text-display-sm tabular">
        {hasPlan ? `${usage.activeListingCount} / ${usage.limit}` : usage.activeListingCount}
      </p>
      <p className="text-small text-emerald-700">
        {hasPlan && usage.phase === "active"
          ? `${remainingSlots(usage.limit ?? 0, usage.activeListingCount)} slots available`
          : detail || headline}
      </p>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        <Link href="/account/listings" className="inline-flex min-h-control items-center text-small font-medium text-emerald-700 underline underline-offset-4 hover:text-ink">
          View my listings
        </Link>
        <Link
          href={hasPlan ? "/account/billing" : "/account/billing/checkout"}
          className="inline-flex min-h-control items-center text-small font-medium text-emerald-700 underline underline-offset-4 hover:text-ink"
        >
          {hasPlan ? "Manage plan" : "Choose a plan"}
        </Link>
      </div>
    </section>
  );
}

/** How many saves the overview previews before sending the user to the full list. */
const SAVED_PREVIEW = 3;

/**
 * The newest saves, or the empty state when there are none. Shows what the shortlist actually
 * holds: the card used to promise "saved homes will appear here" even to someone with a shortlist.
 */
async function SavedPanel({ userId }: { userId: string }) {
  // Only listings that are still published count, which reads the clock.
  await connection();
  const saved = await savedListings(getDb(), userId);
  if (saved.length === 0) {
    return (
      <EmptyState
        icon={<Heart />}
        title="Saved homes will appear here"
        description="Tap the heart on any listing to keep it on your shortlist."
        action={
          <Link href={SEARCH_PATH} className={buttonClasses({ variant: "secondary" })}>
            Explore properties
          </Link>
        }
      />
    );
  }
  return (
    <section aria-labelledby="saved-heading" className="flex flex-col gap-4 rounded-lg border border-line bg-white p-5">
      <div className="flex items-center justify-between gap-4">
        <h2 id="saved-heading" className="text-title">
          Saved properties
        </h2>
        <Badge>{saved.length}</Badge>
      </div>
      <ul className="flex flex-col gap-3">
        {saved.slice(0, SAVED_PREVIEW).map((listing) => (
          <li key={listing.id} className="flex items-center gap-3">
            <ListingImage
              baseUrl={publicImageBaseUrl(listing.coverKey)}
              alt={cardImageAlt(listing)}
              sizes="80px"
              className="w-20 shrink-0 rounded-md"
            />
            <div className="flex min-w-0 flex-col">
              <Link
                href={listingHref(listing.slug)}
                className="block truncate text-small font-medium text-ink underline-offset-4 hover:underline"
              >
                {listing.title}
              </Link>
              <p className="tabular text-micro text-slate-600">
                {formatKes(listing.priceKes)}
                {listing.rentPeriod && <> {RENT_SUFFIX[listing.rentPeriod]}</>}
              </p>
            </div>
          </li>
        ))}
      </ul>
      <Link href="/account/saved" className={buttonClasses({ variant: "secondary", className: "self-start" })}>
        {saved.length > SAVED_PREVIEW ? `View all ${saved.length} saved` : "View saved properties"}
      </Link>
    </section>
  );
}

async function Overview({ searchParams }: { searchParams: SearchParams }) {
  const [user, params] = await Promise.all([requireUser(), searchParams]);
  const profile = await getListerProfile(getDb(), user.id);
  const isLister = hasAnyRole(user.roles, LISTER_ROLES);
  const usage = isLister && profile ? await getListingPlanUsage(getDb(), user.id) : null;

  return (
    <>
      <PageHeading
        title={`${greetingFor(new Date())}, ${firstName(user.name)}`}
        description={
          isLister ? "Your properties, enquiries and verification at a glance." : "Your saved homes and account at a glance."
        }
        action={
          usage ? (
            <Link href="/account/listings/new" className={buttonClasses({ size: "lg", className: "self-start" })}>
              <Plus aria-hidden="true" className="size-4" />
              Add a property
            </Link>
          ) : undefined
        }
      />
      {params.welcome === "lister" && (
        <FormAlert
          className="mb-6"
          state={{ message: "Your listing profile is ready. Add your first property whenever you like." }}
        />
      )}
      {usage && (
        <>
          <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <ActiveListingsCard usage={usage} />
            <Suspense fallback={<StatCardsSkeleton />}>
              <StatCards userId={user.id} />
            </Suspense>
          </div>
          <Suspense fallback={null}>
            <SinceVerified userId={user.id} />
          </Suspense>
        </>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        {profile ? (
          <section aria-labelledby="profile-heading" className="flex flex-col gap-4 rounded-lg border border-line bg-white p-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <h2 id="profile-heading" className="text-title">
                  {profile.displayName}
                </h2>
                <p className="text-small text-slate-600">{LISTER_TYPE_LABELS[profile.listerType]}</p>
              </div>
              <Suspense fallback={<Skeleton className="h-6 w-28 rounded-full" />}>
                <ProfileBadge userId={user.id} />
              </Suspense>
            </div>
            {profile.phone && (
              <p className="flex items-center gap-2 text-small text-ink">
                <Phone aria-hidden="true" className="size-4 text-slate-600" />
                <span className="tabular">{displayKenyanPhone(profile.phone)}</span>
              </p>
            )}
            <Link href="/account/profile" className={buttonClasses({ variant: "secondary", className: "self-start" })}>
              Edit listing profile
            </Link>
          </section>
        ) : (
          <section aria-labelledby="start-listing-heading" className="flex flex-col gap-3 rounded-lg border border-line bg-white p-5">
            <span aria-hidden="true" className="inline-flex size-10 items-center justify-center rounded-full bg-mint-50 text-emerald-700">
              <UserRound className="size-5" />
            </span>
            <h2 id="start-listing-heading" className="text-title">
              {isLister ? "Finish your listing profile" : "Want to list property?"}
            </h2>
            <p className="text-small text-slate-600">
              Tell buyers who you are and how to reach you. You can list as an agent, a private owner or a developer.
            </p>
            <Link href="/account/onboarding" className={buttonClasses({ variant: "quiet", className: "self-start" })}>
              Set up a listing profile
            </Link>
          </section>
        )}
        <Suspense fallback={<Skeleton className="h-56 rounded-lg" />}>
          <SavedPanel userId={user.id} />
        </Suspense>
      </div>
    </>
  );
}

function StatCardsSkeleton() {
  return (
    <>
      {Array.from({ length: 3 }, (_, i) => (
        <Skeleton key={i} className="h-40 rounded-lg" />
      ))}
    </>
  );
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <span className="sr-only">Loading your account</span>
      <Skeleton className="h-10 w-80 max-w-full" />
      <div className="grid gap-4 xl:grid-cols-2">
        <Skeleton className="h-48" />
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}

export default function AccountOverviewPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<OverviewSkeleton />}>
      <Overview searchParams={searchParams} />
    </Suspense>
  );
}
