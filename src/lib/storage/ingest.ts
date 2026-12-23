import "server-only";
import { avatarVariantKeys, isListingImageBaseKey, isOwnAvatarBaseKey, variantKeys } from "./keys";
import {
  AVATAR_SIZES,
  MAX_AVATAR_VARIANT_BYTES,
  MAX_VARIANT_BYTES,
  MIN_AVATAR_SIDE,
  MIN_PHOTO_HEIGHT,
  MIN_PHOTO_WIDTH,
  REJECT_MESSAGES,
  VARIANT_WIDTHS,
  variantSuffix,
  type AvatarSize,
  type VariantWidth,
} from "./limits";
import { type ObjectStore } from "./object-store";
import { readWebpDimensions, WEBP_HEADER_BYTES } from "./webp-header";

/**
 * Finalizing an upload (prompt `free-tier-hosting` decisions 1–5). The browser encodes the variants
 * and PUTs each one to the final public key the server signed for it, so nothing here decodes an
 * image: each stored object is checked with a `head` and the first bytes of its WebP container.
 *
 * This is a deliberate reduction in guarantee. Before, every stored pixel had been produced by
 * trusted code; now a signed-in user can store a valid WebP container with an arbitrary payload
 * behind it. It is accepted because images are not executed, they are served from the storage host
 * rather than the app origin with a fixed `image/webp` type and `nosniff`, keys are server-generated
 * and scoped per user, and the size caps below still apply. `docs/OPERATIONS.md` records it.
 */

export class UploadError extends Error {
  constructor(public readonly userMessage: string) {
    super(userMessage);
    this.name = "UploadError";
  }
}

/** Shown when the browser sends a key or a variant list the server would never have issued. */
export const INVALID_UPLOAD = "That upload is not valid. Please try again.";

export interface FinalizedImage {
  baseKey: string;
  width: number;
  height: number;
}

interface StoredDimensions {
  width: number;
  height: number;
}

/**
 * One stored variant: it must exist, be a plausible size, carry the content type it was signed
 * with, and start with a WebP header we can read the dimensions out of. No decode.
 */
async function readStoredVariant(store: ObjectStore, key: string, maxBytes: number): Promise<StoredDimensions> {
  const info = await store.head(key);
  if (!info) throw new UploadError(REJECT_MESSAGES.incomplete);
  if (info.size === 0 || info.size > maxBytes) throw new UploadError(REJECT_MESSAGES.incomplete);
  if (info.contentType !== "image/webp") throw new UploadError(REJECT_MESSAGES.incomplete);

  const header = await store.getRange(key, WEBP_HEADER_BYTES);
  const dimensions = header ? readWebpDimensions(header) : null;
  if (!dimensions) throw new UploadError(REJECT_MESSAGES.unreadable);
  return dimensions;
}

/**
 * Checks every variant the browser uploaded under `baseKey` and returns the size to store on the
 * image row. On any failure every variant of that base key is deleted, so a refused photo leaves
 * nothing behind; whatever a half-finished upload left is removed by `sweepOrphans` anyway.
 */
export async function finalizePhotoVariants(args: {
  publicStore: ObjectStore;
  listingId: string;
  baseKey: string;
}): Promise<FinalizedImage> {
  const { publicStore, listingId, baseKey } = args;
  // Only a base key this server could have issued for this listing, so nobody can point finalize at
  // another listing's photos or at an arbitrary object in the bucket.
  if (!isListingImageBaseKey(baseKey, listingId)) throw new UploadError(INVALID_UPLOAD);

  try {
    const sizes: StoredDimensions[] = [];
    for (const width of VARIANT_WIDTHS as readonly VariantWidth[]) {
      const stored = await readStoredVariant(publicStore, `${baseKey}${variantSuffix(width)}`, MAX_VARIANT_BYTES);
      // A variant may be smaller than its target (a small source is never enlarged) but never larger.
      if (stored.width > width || stored.height > width) throw new UploadError(REJECT_MESSAGES.incomplete);
      sizes.push(stored);
    }
    const largest = sizes[sizes.length - 1];
    if (largest.width < MIN_PHOTO_WIDTH || largest.height < MIN_PHOTO_HEIGHT) {
      throw new UploadError(REJECT_MESSAGES.dimensions);
    }
    return { baseKey, width: largest.width, height: largest.height };
  } catch (error) {
    await deleteImageObjects(publicStore, baseKey).catch(() => undefined);
    throw error;
  }
}

/** Removes every stored variant of one photo. */
export async function deleteImageObjects(store: ObjectStore, baseKey: string): Promise<void> {
  await store.delete(variantKeys(baseKey));
}

/**
 * The same check for a profile photo or an agency logo: fixed squares, so each variant must be
 * exactly its target size. A stored square under `MIN_AVATAR_SIDE` is reported as too small —
 * whether the *source* was large enough is settled in the browser, which crops and encodes it.
 */
export async function finalizeAvatarVariants(args: {
  publicStore: ObjectStore;
  userId: string;
  baseKey: string;
}): Promise<string> {
  const { publicStore, userId, baseKey } = args;
  if (!isOwnAvatarBaseKey(baseKey, userId)) throw new UploadError(INVALID_UPLOAD);

  try {
    for (const size of AVATAR_SIZES as readonly AvatarSize[]) {
      const stored = await readStoredVariant(publicStore, `${baseKey}${variantSuffix(size)}`, MAX_AVATAR_VARIANT_BYTES);
      if (stored.width !== size || stored.height !== size) {
        throw new UploadError(
          Math.min(stored.width, stored.height) < MIN_AVATAR_SIDE ? REJECT_MESSAGES.avatarDimensions : REJECT_MESSAGES.incomplete,
        );
      }
    }
    return baseKey;
  } catch (error) {
    await deleteAvatarObjects(publicStore, baseKey).catch(() => undefined);
    throw error;
  }
}

/** Removes every stored variant of one avatar. */
export async function deleteAvatarObjects(store: ObjectStore, baseKey: string): Promise<void> {
  await store.delete(avatarVariantKeys(baseKey));
}
