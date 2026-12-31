import Link from "next/link";
import { Bath, BedDouble, Car, LandPlot, Ruler, type LucideIcon } from "lucide-react";
import { ListingImage } from "@/components/listings/ListingImage";
import { listingLocation } from "@/components/listings/ListingSummary";
import { SaveButton, type SaveButtonProps } from "@/components/listing/SaveButton";
import { Avatar, Badge, Skeleton, VerifiedBadge } from "@/components/ui";
import type { PublicListingCard } from "@/db/queries/public-listings";
import { formatKes } from "@/lib/format";
import { RENT_SUFFIX, cardFactChips, cardImageAlt, type CardFactKind } from "@/lib/search/card";

/** A public card with its images resolved to URLs. Storage keys never reach the browser. */
export type PropertyCardData = Omit<PublicListingCard, "coverKey" | "listerAvatarKey"> & {
  coverUrl: string | null;
  listerAvatarUrl: string | null;
};

/**
 * Phones ≤480px: the photo is the 42% column of the split card, so it never needs more than
 * ~45vw. Wider viewports show the stacked card.
 */
const SPLIT_IMAGE_SIZES = "(max-width: 480px) 45vw,";

/** `sizes` for the 1 / 2 / 3-column card grids inside the 1440px shell. */
export const CARD_IMAGE_SIZES = `${SPLIT_IMAGE_SIZES} (min-width: 1280px) 440px, (min-width: 640px) 50vw, 100vw`;

/**
 * The card grid: one column on phones, 2 from sm, 3 from xl. The cards have no frame, so rows sit
 * further apart than columns.
 */
export const CARD_GRID = "grid grid-cols-1 gap-y-5 sm:grid-cols-2 sm:gap-x-5 sm:gap-y-8 xl:grid-cols-3";

/** Explore results: 1 / 2 / 4 columns in the results column beside the 176px filter sidebar. */
export const SEARCH_CARD_GRID = "grid grid-cols-1 gap-y-5 sm:grid-cols-2 sm:gap-x-5 sm:gap-y-8 xl:grid-cols-4";

/** `sizes` for `SEARCH_CARD_GRID`: four cards share the 1440px shell minus the filter sidebar. */
export const SEARCH_CARD_IMAGE_SIZES = `${SPLIT_IMAGE_SIZES} (min-width: 1280px) 280px, (min-width: 640px) 50vw, 100vw`;

/** Home listings: 1 / 2 / 5 columns (owner request 2026-12-31); `HOME_SLOTS` fills two rows of 5. */
export const HOME_CARD_GRID = "grid grid-cols-1 gap-y-5 sm:grid-cols-2 sm:gap-x-5 sm:gap-y-8 xl:grid-cols-5";

/** `sizes` for `HOME_CARD_GRID` inside the 1440px shell. */
export const HOME_CARD_IMAGE_SIZES = `${SPLIT_IMAGE_SIZES} (min-width: 1280px) 280px, (min-width: 640px) 50vw, 100vw`;

/** The white pill over the photo, in sentence case. */
const PHOTO_CHIP = "bg-white px-2.5 py-1";

/**
 * Phones ≤480px (owner requests 2026-12-25 and 2026-12-31): the same card laid out as a
 * two-column grid — the photo left at 42%, the details right at 58%, at least 160px tall. Only
 * the layout is scoped to `max-[480px]:`; chips, heart, type and fact pills are the stacked card's.
 */
const SPLIT_CARD =
  "max-[480px]:grid max-[480px]:grid-cols-[42%_58%] max-[480px]:items-stretch max-[480px]:min-h-[160px]";

/** The photo column: full card height, cropped (`object-cover`) not squashed. */
const SPLIT_MEDIA = "max-[480px]:h-full";

/** `min-w-0` lets the 58% column shrink, so a long title or location can never widen the page. */
const SPLIT_BODY = "max-[480px]:min-w-0 max-[480px]:pl-3 max-[480px]:pt-0.5";

/** The narrow column gives a long title two lines and breaks unspaced words. */
const SPLIT_TITLE = "max-[480px]:line-clamp-2 max-[480px]:[overflow-wrap:anywhere]";

const FACT_ICONS: Record<CardFactKind, LucideIcon> = {
  beds: BedDouble,
  baths: Bath,
  area: Ruler,
  land: LandPlot,
  parking: Car,
};

export function listingHref(slug: string): string {
  return `/properties/${slug}`;
}

/**
 * The property card (owner request 2026-12-31, photo first and borderless): no frame, just a
 * large rounded photo with the verified chip top-left and the heart top-right, then the title,
 * location, price, a row of fact pills and the lister in small type. The price stays first in the markup (and for screen readers);
 * `order` moves it under the location on screen. The title link is stretched over the whole card;
 * the heart sits above it so both stay usable. On phones ≤480px the same markup reads as the
 * horizontal card (see `SPLIT_CARD`).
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
  const split = splitOnMobile;
  const chips = cardFactChips(listing);
  return (
    <article
      className={`group relative flex w-full flex-col rounded-xl has-[h3_a:focus-visible]:outline has-[h3_a:focus-visible]:outline-2 has-[h3_a:focus-visible]:outline-offset-2 has-[h3_a:focus-visible]:outline-emerald-600${
        split ? ` ${SPLIT_CARD}` : ""
      }`}
    >
      <div className={`relative overflow-hidden rounded-xl bg-mint-100${split ? ` ${SPLIT_MEDIA}` : ""}`}>
        <ListingImage
          baseUrl={listing.coverUrl}
          alt={cardImageAlt(listing)}
          sizes={sizes}
          eager={eager}
          className={`aspect-[20/19] motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-[1.03]${
            split ? " max-[480px]:aspect-auto max-[480px]:h-full" : ""
          }`}
        />
        {(listing.verified || featured) && (
          <div
            className={`absolute left-2.5 right-14 top-2.5 flex flex-wrap gap-1.5${
              split ? " max-[480px]:bottom-2 max-[480px]:left-2 max-[480px]:right-2 max-[480px]:top-auto" : ""
            }`}
          >
            {listing.verified && <VerifiedBadge className={`${PHOTO_CHIP} text-emerald-700`} />}
            {featured && <Badge className={`${PHOTO_CHIP} text-ink`}>Featured</Badge>}
          </div>
        )}
        {save && (
          <SaveButton
            {...save}
            size="sm"
            className={`absolute right-2.5 top-2.5${split ? " max-[480px]:right-2 max-[480px]:top-2" : ""}`}
          />
        )}
      </div>
      <div className={`flex flex-1 flex-col pt-3${split ? ` ${SPLIT_BODY}` : ""}`}>
        <p className="tabular order-3 mt-1.5 text-title font-bold text-ink">
          {formatKes(listing.priceKes)}
          {listing.rentPeriod && (
            <span className="text-small font-medium text-slate-600">
              {" "}
              {RENT_SUFFIX[listing.rentPeriod]}
            </span>
          )}
        </p>
        <h3 className={`order-1 line-clamp-1 text-body font-semibold text-ink${split ? ` ${SPLIT_TITLE}` : ""}`}>
          <Link
            href={listingHref(listing.slug)}
            className="after:absolute after:inset-0 after:content-[''] hover:underline focus-visible:outline-none"
          >
            {listing.title}
          </Link>
        </h3>
        <p className={`order-2 mt-0.5 truncate text-small text-slate-600`}>
          {listingLocation(listing)}
        </p>
        {chips.length > 0 && (
          <ul className={`order-4 mt-2 flex flex-wrap gap-1.5${split ? " max-[480px]:gap-1" : ""}`}>
            {chips.map((fact) => {
              const Icon = FACT_ICONS[fact.kind];
              return (
                <li
                  key={fact.kind}
                  title={fact.label}
                  className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-micro text-slate-700"
                >
                  <Icon aria-hidden="true" className="size-3.5 shrink-0 text-slate-600" />
                  {fact.value === fact.label ? (
                    fact.label
                  ) : (
                    <>
                      <span aria-hidden="true">{fact.value}</span>
                      <span className="sr-only">{fact.label}</span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {listing.listerName && (
          <div className="order-5 mt-auto pt-2.5">
            <p className="flex items-center gap-2 text-micro text-slate-600">
              <Avatar name={listing.listerName} baseUrl={listing.listerAvatarUrl} size="xs" />
              <span className="truncate">
                <span className="sr-only">Listed by </span>
                {listing.listerName}
              </span>
            </p>
          </div>
        )}
      </div>
    </article>
  );
}

/** Matches the card (stacked, or the ≤480px split card), so streamed results don't shift the page. */
export function PropertyCardSkeleton() {
  return (
    <div className={`flex flex-col ${SPLIT_CARD}`}>
      <Skeleton className={`aspect-[20/19] rounded-xl ${SPLIT_MEDIA} max-[480px]:aspect-auto`} />
      <div className={`flex flex-col gap-2 pt-3 ${SPLIT_BODY}`}>
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-3 w-3/5" />
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-5 w-2/3 rounded-full" />
        <div className="mt-1 flex items-center gap-2">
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
