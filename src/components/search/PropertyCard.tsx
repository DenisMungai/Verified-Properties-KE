import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ListingImage } from "@/components/listings/ListingImage";
import { listingLocation } from "@/components/listings/ListingSummary";
import { SaveButton, type SaveButtonProps } from "@/components/listing/SaveButton";
import { Avatar, Badge, Skeleton, VerifiedBadge } from "@/components/ui";
import type { PublicListingCard } from "@/db/queries/public-listings";
import { formatKes } from "@/lib/format";
import { RENT_SUFFIX, cardFacts, cardImageAlt } from "@/lib/search/card";

/** A public card with its images resolved to URLs. Storage keys never reach the browser. */
export type PropertyCardData = Omit<PublicListingCard, "coverKey" | "listerAvatarKey"> & {
  coverUrl: string | null;
  listerAvatarUrl: string | null;
};

/**
 * Phones ≤480px: the photo is the 42% column of the split card, so it never needs more than
 * ~45vw. Wider viewports keep the design's stacked card.
 */
const SPLIT_IMAGE_SIZES = "(max-width: 480px) 45vw,";

/** `sizes` for the 1 / 2 / 3-column card grids inside the 1440px shell. */
export const CARD_IMAGE_SIZES = `${SPLIT_IMAGE_SIZES} (min-width: 1280px) 440px, (min-width: 640px) 50vw, 100vw`;

/** The design's card grid: one column on phones, 2 from sm, 3 from xl. 12px gap on ≤480px. */
export const CARD_GRID = "grid grid-cols-1 gap-4 max-[480px]:gap-[12px] sm:grid-cols-2 sm:gap-5 xl:grid-cols-3";

/** Explore results: 1 / 2 / 4 columns in the results column beside the 176px filter sidebar. */
export const SEARCH_CARD_GRID = "grid grid-cols-1 gap-4 max-[480px]:gap-[12px] sm:grid-cols-2 sm:gap-5 xl:grid-cols-4";

/** `sizes` for `SEARCH_CARD_GRID`: four cards share the 1440px shell minus the filter sidebar. */
export const SEARCH_CARD_IMAGE_SIZES = `${SPLIT_IMAGE_SIZES} (min-width: 1280px) 280px, (min-width: 640px) 50vw, 100vw`;

/** Home listings: 1 / 2 / 4 columns, no 3-column step, so `HOME_SLOTS` rows always fill. */
export const HOME_CARD_GRID = "grid grid-cols-1 gap-4 max-[480px]:gap-[12px] sm:grid-cols-2 sm:gap-5 xl:grid-cols-4";

/** `sizes` for `HOME_CARD_GRID` inside the 1440px shell. */
export const HOME_CARD_IMAGE_SIZES = `${SPLIT_IMAGE_SIZES} (min-width: 1280px) 340px, (min-width: 640px) 50vw, 100vw`;

/** The design's white chip over the photo. On ≤480px it wraps instead of overflowing the photo. */
const PHOTO_CHIP = "rounded bg-white px-2.5 py-1 uppercase tracking-wide max-[480px]:whitespace-normal max-[480px]:px-2";

/**
 * Phones ≤480px (owner request 2026-12-25): the card becomes a two-column grid — photo left at
 * 42%, details right at 58% — minimum 182px tall, 14px radius with the photo's left corners
 * rounded to match, and a soft lift instead of the stacked card's hover-only shadow. Everything
 * is scoped to `max-[480px]:`, so the design's stacked card from 481px up is untouched.
 */
const SPLIT_CARD =
  "max-[480px]:grid max-[480px]:grid-cols-[42%_58%] max-[480px]:items-stretch max-[480px]:min-h-[182px] " +
  "max-[480px]:rounded-[14px] max-[480px]:shadow-[0_6px_22px_rgba(21,39,30,0.08)] " +
  "max-[480px]:hover:shadow-[0_6px_22px_rgba(21,39,30,0.08)]";

/** The photo column: full card height, left corners only, cropped (`object-cover`) not squashed. */
const SPLIT_MEDIA = "max-[480px]:h-full max-[480px]:overflow-hidden max-[480px]:rounded-l-[14px]";

/** `min-w-0` lets the 58% column shrink, so a long title or location can never widen the page. */
const SPLIT_BODY = "max-[480px]:min-w-0 max-[480px]:px-[13px] max-[480px]:py-3";

export function listingHref(slug: string): string {
  return `/properties/${slug}`;
}

/**
 * Design "Property card - reusable" (prompt ui-design-cards-detail): wide photo with the verified
 * chip top-left and the heart top-right, then price first, title, location, facts and the lister.
 * The title link is stretched over the whole card; the heart sits above it so both stay usable.
 * On phones ≤480px the same markup reads as a horizontal card (see `SPLIT_CARD`).
 */
export function PropertyCard({
  listing,
  featured = false,
  save,
  sizes = CARD_IMAGE_SIZES,
  eager = false,
  splitOnMobile = true,
}: {
  listing: PropertyCardData;
  featured?: boolean;
  /** The heart; omitted where saving doesn't apply. */
  save?: SaveButtonProps;
  sizes?: string;
  /** First card above the fold: its photo loads at once, with high priority. */
  eager?: boolean;
  /**
   * The ≤480px horizontal layout. Off for cards that are not stacked in one column on phones —
   * the detail page's `CardRail`, where each card is a fixed-width slide.
   */
  splitOnMobile?: boolean;
}) {
  const facts = cardFacts(listing);
  return (
    <article
      className={`relative flex w-full flex-col overflow-hidden rounded-xl border border-line bg-white transition-shadow duration-200 hover:shadow-sm has-[h3_a:focus-visible]:outline has-[h3_a:focus-visible]:outline-2 has-[h3_a:focus-visible]:outline-offset-2 has-[h3_a:focus-visible]:outline-emerald-600${
        splitOnMobile ? ` ${SPLIT_CARD}` : ""
      }`}
    >
      <div className={`relative${splitOnMobile ? ` ${SPLIT_MEDIA}` : ""}`}>
        <ListingImage
          baseUrl={listing.coverUrl}
          alt={cardImageAlt(listing)}
          sizes={sizes}
          eager={eager}
          className={`aspect-video${splitOnMobile ? " max-[480px]:aspect-auto max-[480px]:h-full" : ""}`}
        />
        {(listing.verified || featured) && (
          <div
            className={`absolute left-3 top-3 flex flex-wrap gap-1.5${
              splitOnMobile ? " max-[480px]:left-2 max-[480px]:right-2 max-[480px]:top-auto max-[480px]:bottom-2" : ""
            }`}
          >
            {listing.verified && <VerifiedBadge className={`${PHOTO_CHIP} text-emerald-700`} />}
            {featured && <Badge className={`${PHOTO_CHIP} text-ink`}>Featured</Badge>}
          </div>
        )}
        {save && <SaveButton {...save} size="sm" className="absolute right-3 top-3" />}
      </div>
      <div className={`flex flex-1 flex-col p-4${splitOnMobile ? ` ${SPLIT_BODY}` : ""}`}>
        <p className="tabular text-title font-bold text-ink">
          {formatKes(listing.priceKes)}
          {listing.rentPeriod && <span> {RENT_SUFFIX[listing.rentPeriod]}</span>}
        </p>
        <h3
          className={`mt-1 line-clamp-2 text-small font-medium text-ink${
            splitOnMobile ? " max-[480px]:[overflow-wrap:anywhere]" : ""
          }`}
        >
          <Link
            href={listingHref(listing.slug)}
            className="after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:outline-none"
          >
            {listing.title}
          </Link>
        </h3>
        <p className="mt-1 truncate text-small text-slate-600">{listingLocation(listing)}</p>
        {facts.length > 0 && (
          /* The beds / baths / area line wraps rather than truncating on the narrow split card. */
          <p className={`mt-2 truncate text-micro text-slate-600${splitOnMobile ? " max-[480px]:whitespace-normal" : ""}`}>
            {facts.join(" · ")}
          </p>
        )}
        {listing.listerName && (
          <div className={`mt-auto pt-3${splitOnMobile ? " max-[480px]:hidden" : ""}`}>
            <p className="flex items-center gap-2 border-t border-line pt-3 text-micro text-slate-700">
              <Avatar name={listing.listerName} baseUrl={listing.listerAvatarUrl} size="xs" />
              <span className="truncate">
                <span className="sr-only">Listed by </span>
                {listing.listerName}
              </span>
            </p>
          </div>
        )}
        {splitOnMobile && (
          /*
           * The ≤480px card's closing line, where the lister footer sits on wider cards. The
           * title link already stretches over the whole card, so this is the visible cue for it,
           * not a second link: a nested anchor would sit under that overlay and read twice.
           */
          <span
            aria-hidden="true"
            className="mt-auto hidden items-center gap-1 pt-2 text-micro font-semibold text-emerald-700 max-[480px]:flex"
          >
            View listing
            <ArrowRight aria-hidden="true" className="size-3" />
          </span>
        )}
      </div>
    </article>
  );
}

/** Matches the ≤480px split card, so streamed results don't shift the page as they land. */
export function PropertyCardSkeleton() {
  return (
    <div
      className={`overflow-hidden rounded-xl border border-line bg-white ${SPLIT_CARD} max-[480px]:border-transparent max-[480px]:shadow-none`}
    >
      <Skeleton className={`aspect-video rounded-none ${SPLIT_MEDIA} max-[480px]:aspect-auto`} />
      <div className={`flex flex-col gap-2 p-4 ${SPLIT_BODY}`}>
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/5" />
        <Skeleton className="mt-1 h-3 w-1/3" />
        <div className="mt-2 flex items-center gap-2 border-t border-line pt-3 max-[480px]:hidden">
          <Skeleton className="size-5 rounded-full" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      </div>
    </div>
  );
}

/** Placeholder grid while results stream in. */
export function PropertyGridSkeleton({
  count = 6,
  grid = CARD_GRID,
  className,
}: {
  count?: number;
  grid?: string;
  className?: string;
}) {
  return (
    <div aria-busy="true" className={className}>
      <span className="sr-only">Loading properties…</span>
      <div className={grid}>
        {Array.from({ length: count }, (_, i) => (
          <PropertyCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
