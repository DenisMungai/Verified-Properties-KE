import "server-only";
import { z } from "zod";
import { withTransaction, type Tx } from "@/db/tx";
import { GENERIC_FAILURE, type ClientActionResult } from "@/lib/action-state";
import { failureLogger } from "@/lib/log";
import {
  RateLimitUnavailableError,
  checkRateLimits,
  rateLimitKey,
  tooManyAttemptsMessage,
  type RateLimitPolicy,
} from "@/lib/rate-limit";
import { getPublicStore } from "@/lib/storage";
import { deleteAvatarObjects, finalizeAvatarVariants, INVALID_UPLOAD, UploadError } from "@/lib/storage/ingest";
import { avatarVariantKeys, newAvatarBaseKey } from "@/lib/storage/keys";
import { AVATAR_SIZES, IMMUTABLE_CACHE, MAX_AVATAR_VARIANT_BYTES, PRESIGN_SECONDS } from "@/lib/storage/limits";
import { StorageNotConfiguredError } from "@/lib/storage/object-store";

/**
 * One round image held in the avatar store: a lister's profile photo (prompt lister-avatars) or an
 * agency's logo (prompt S23 decision 9). The browser encodes the square WebP variants itself and
 * PUTs each one to the final public key the server signed for it (prompt `free-tier-hosting`);
 * finalize validates the stored objects, then points the row at them. The owner is resolved on the
 * server at every step and re-checked when the row is written. Logs carry no keys or personal data.
 *
 * Callers (Server Actions) check the session first and refresh the page after a success.
 */

/**
 * The byte length of each variant the browser encoded, in `widths` order. Nothing else about the
 * upload comes from the browser: the keys and the content type are the server's.
 */
export function variantSizesSchema(widths: readonly number[], maxBytes: number) {
  return z
    .array(z.object({ width: z.int(), size: z.int().min(1).max(maxBytes) }), { error: INVALID_UPLOAD })
    .length(widths.length, { error: INVALID_UPLOAD })
    .refine((list) => list.every((variant, index) => variant.width === widths[index]), { error: INVALID_UPLOAD });
}

/** What the browser asks for: one presigned PUT per square variant. */
export const avatarUploadRequestSchema = z.object({
  variants: variantSizesSchema(AVATAR_SIZES, MAX_AVATAR_VARIANT_BYTES),
});

const finalizeSchema = z.object({ baseKey: z.string().max(200) });

/** One signed PUT the browser should send a variant to. */
export interface VariantUpload {
  width: number;
  url: string;
}

export interface AvatarSlot<Target> {
  /** Log tag, e.g. `avatar`. */
  tag: string;
  policy: RateLimitPolicy;
  messages: {
    /** Storage is not configured. */
    notSetUp: string;
    /** The caller may not change this image (no profile, not an agency admin). */
    notAllowed: string;
    updated: string;
    removed: string;
  };
  /** What the caller may change, or null when they may not. Read-only. */
  resolve(userId: string): Promise<Target | null>;
  /** The owner segment keys are issued for; finalize accepts only keys issued for it. */
  storageOwner(target: Target): string;
  /**
   * Whether a row already points at this base key. A base key is public (it is in the image URL),
   * and an agency's owner segment is shared by its admins, so finalize must refuse a key that is
   * already in use rather than validate it and then delete the objects the row depends on.
   */
  referenced(baseKey: string): Promise<boolean>;
  /**
   * Points the row at `baseKey` (null clears it) and returns the key it replaced, null when there
   * was none, or `undefined` when nothing was written because the caller lost the right.
   */
  save(tx: Tx, userId: string, target: Target, baseKey: string | null): Promise<string | null | undefined>;
}

export type UploadRequestResult =
  | { ok: true; baseKey: string; uploads: VariantUpload[] }
  | { ok: false; error: string };

/** Step 1: checks the owner and the rate limit, then signs one upload per variant. */
export async function requestAvatarSlotUpload<Target>(
  slot: AvatarSlot<Target>,
  userId: string,
  input: { variants: { width: number; size: number }[] },
): Promise<UploadRequestResult> {
  const parsed = avatarUploadRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? GENERIC_FAILURE };

  try {
    const target = await slot.resolve(userId);
    if (!target) return { ok: false, error: slot.messages.notAllowed };
    const limit = await checkRateLimits([[slot.policy, rateLimitKey(userId)]]);
    if (!limit.ok) return { ok: false, error: tooManyAttemptsMessage(limit.retryAfterSeconds) };

    const baseKey = newAvatarBaseKey(slot.storageOwner(target));
    const store = getPublicStore();
    const keys = avatarVariantKeys(baseKey);
    const uploads: VariantUpload[] = [];
    for (const [index, variant] of parsed.data.variants.entries()) {
      // Content type is fixed here, never taken from the browser.
      uploads.push({ width: variant.width, url: await store.presignPut(keys[index], "image/webp", variant.size, PRESIGN_SECONDS, IMMUTABLE_CACHE) });
    }
    return { ok: true, baseKey, uploads };
  } catch (error) {
    if (error instanceof StorageNotConfiguredError) return { ok: false, error: slot.messages.notSetUp };
    if (!(error instanceof RateLimitUnavailableError)) failureLogger(slot.tag)("request upload", error);
    return { ok: false, error: GENERIC_FAILURE };
  }
}

/** Step 2: validates the stored variants, points the row at them, then drops the old image. */
export async function finalizeAvatarSlotUpload<Target>(
  slot: AvatarSlot<Target>,
  userId: string,
  input: { baseKey: string },
): Promise<ClientActionResult> {
  const parsed = finalizeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: GENERIC_FAILURE };

  // The new image's key until the row points at it; cleared after, so a later failure never
  // deletes the image in use.
  let unclaimed: string | null = null;
  try {
    const target = await slot.resolve(userId);
    if (!target) return { ok: false, error: slot.messages.notAllowed };
    // A key some row already uses is a replay: validating it would be harmless, but every failure
    // path below deletes, and those objects are in use.
    if (await slot.referenced(parsed.data.baseKey)) return { ok: false, error: INVALID_UPLOAD };

    const publicStore = getPublicStore();
    const baseKey = await finalizeAvatarVariants({
      publicStore,
      userId: slot.storageOwner(target),
      baseKey: parsed.data.baseKey,
    });
    unclaimed = baseKey;
    const previous = await withTransaction((tx) => slot.save(tx, userId, target, baseKey));
    if (previous === undefined) {
      await deleteAvatarObjects(publicStore, baseKey).catch(() => undefined);
      return { ok: false, error: slot.messages.notAllowed };
    }
    unclaimed = null;
    // A failed delete is left for the orphan sweep. Never delete the key the row now points at.
    if (previous && previous !== baseKey) await deleteAvatarObjects(publicStore, previous).catch(() => undefined);
  } catch (error) {
    if (unclaimed) await deleteAvatarObjects(getPublicStore(), unclaimed).catch(() => undefined);
    if (error instanceof UploadError) return { ok: false, error: error.userMessage };
    if (error instanceof StorageNotConfiguredError) return { ok: false, error: slot.messages.notSetUp };
    failureLogger(slot.tag)("finalize upload", error);
    return { ok: false, error: GENERIC_FAILURE };
  }
  return { ok: true, message: slot.messages.updated };
}

/** Clears the image; cards fall back to initials. */
export async function removeAvatarSlotImage<Target>(slot: AvatarSlot<Target>, userId: string): Promise<ClientActionResult> {
  try {
    const target = await slot.resolve(userId);
    if (!target) return { ok: false, error: slot.messages.notAllowed };
    const removed = await withTransaction((tx) => slot.save(tx, userId, target, null));
    if (removed === undefined) return { ok: false, error: slot.messages.notAllowed };
    if (removed) await deleteAvatarObjects(getPublicStore(), removed).catch(() => undefined);
  } catch (error) {
    failureLogger(slot.tag)("remove", error);
    return { ok: false, error: GENERIC_FAILURE };
  }
  return { ok: true, message: slot.messages.removed };
}
