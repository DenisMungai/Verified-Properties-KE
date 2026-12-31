import "server-only";
import { properties as p } from "@/db/schema";

/**
 * What a listing says about the property: shared by the public detail page and the lister's
 * editor. Every column here is public once the listing is published. Never add exact
 * coordinates, review fields, the pause reason or owner ids: callers add those themselves where
 * they are allowed.
 */
export const listingContentColumns = {
  title: p.title,
  description: p.description,
  listingType: p.listingType,
  category: p.category,
  subtype: p.subtype,
  priceKes: p.priceKes,
  rentPeriod: p.rentPeriod,
  bedrooms: p.bedrooms,
  bathrooms: p.bathrooms,
  areaSqm: p.areaSqm,
  landSize: p.landSize,
  landSizeUnit: p.landSizeUnit,
  furnished: p.furnished,
  parkingSpaces: p.parkingSpaces,
  amenities: p.amenities,
  zoningNotes: p.zoningNotes,
  county: p.county,
  town: p.town,
  neighbourhood: p.neighbourhood,
};
