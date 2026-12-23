/**
 * Photo limits, variant sizes and the words shown when an upload is refused (prompt S4 decisions 3
 * and 4; prompt `free-tier-hosting` part A). Client-safe: the browser encodes to exactly these
 * sizes and the server validates against the same numbers.
 */
export const IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type ImageMime = (typeof IMAGE_MIME_TYPES)[number];

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const MAX_PHOTOS_PER_LISTING = 20;
export const MIN_PHOTO_WIDTH = 800;
export const MIN_PHOTO_HEIGHT = 600;
/** How large a source image the browser will decode before giving up. */
export const MAX_INPUT_PIXELS = 40_000_000;
export const MAX_MEGAPIXELS = MAX_INPUT_PIXELS / 1_000_000;
export const PRESIGN_SECONDS = 5 * 60;
export const PHOTO_ALT_MIN = 5;
export const PHOTO_ALT_MAX = 200;
/** Listings with this many photos meet the featured quality bar (plan §5); shown as a tip only. */
export const FEATURED_PHOTO_COUNT = 5;

/** WebP widths written for every photo, smallest first. */
export const VARIANT_WIDTHS = [480, 960, 1600] as const;
export type VariantWidth = (typeof VARIANT_WIDTHS)[number];

/** Encode quality the browser asks `toBlob` for, matching what sharp used per width. */
export function variantQuality(width: VariantWidth): number {
  return width === 480 ? 0.75 : 0.8;
}

/**
 * The largest a stored variant may be. A 1600px WebP at quality 0.8 is well under 1 MB even for a
 * busy photograph, so this only catches a client that uploaded something other than the variant it
 * was signed for; it is not a quality bar.
 */
export const MAX_VARIANT_BYTES = 2 * 1024 * 1024;
/** Squares are small; the same reasoning as `MAX_VARIANT_BYTES` with far less to encode. */
export const MAX_AVATAR_VARIANT_BYTES = 512 * 1024;

/**
 * Public listing images never change under a key, so they can be cached for a year. Client-safe
 * because the browser now sends it as the `Cache-Control` of each variant it PUTs, matching what
 * the server signed.
 */
export const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

export function isImageMime(value: string): value is ImageMime {
  return (IMAGE_MIME_TYPES as readonly string[]).includes(value);
}

/** The smallest stored variant that covers `width`, capped at the largest. */
export function variantFor(width: number): VariantWidth {
  return VARIANT_WIDTHS.find((w) => w >= width) ?? VARIANT_WIDTHS[VARIANT_WIDTHS.length - 1];
}

/** File name suffix of a variant, appended to an image's base key or base URL. */
export function variantSuffix(width: VariantWidth | AvatarSize): string {
  return `-${width}.webp`;
}

/** Lister profile photos (prompt lister-avatars decision 3): square WebP variants, smallest first. */
export const AVATAR_SIZES = [128, 384] as const;
export type AvatarSize = (typeof AVATAR_SIZES)[number];
export const MIN_AVATAR_SIDE = 200;
export const AVATAR_QUALITY = 0.8;

/** The smallest stored avatar variant that covers `width`, capped at the largest. */
export function avatarVariantFor(width: number): AvatarSize {
  return AVATAR_SIZES.find((size) => size >= width) ?? AVATAR_SIZES[AVATAR_SIZES.length - 1];
}

/**
 * Every message an upload can fail with. Client-safe so the browser encoder and the server
 * validator say the same thing about the same problem.
 */
export const REJECT_MESSAGES = {
  type: "Upload a JPEG, PNG or WebP photo.",
  size: "Photos must be 8 MB or smaller.",
  dimensions: `Photos must be at least ${MIN_PHOTO_WIDTH} × ${MIN_PHOTO_HEIGHT} pixels.`,
  unreadable: "That image could not be read. Try exporting it as a JPEG.",
  avatarDimensions: `Profile photos must be at least ${MIN_AVATAR_SIDE} × ${MIN_AVATAR_SIDE} pixels.`,
  pixelLimit: `Photos must be ${MAX_MEGAPIXELS} megapixels or smaller.`,
  /** The browser could not produce WebP: an old build that ignores the requested type. */
  unsupportedBrowser:
    "This browser can't prepare photos for upload. Please update it, or use Chrome, Firefox, Safari or Edge.",
  /** A variant never arrived in storage, or arrived as something other than what was signed for. */
  incomplete: "That photo didn't finish uploading. Please try again.",
} as const;
