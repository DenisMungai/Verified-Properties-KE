import "server-only";
import { AVATARS_PREFIX, baseKeyOfAvatarVariant, baseKeyOfVariant, LISTINGS_PREFIX, UPLOADS_PREFIX, VERIFICATION_PREFIX } from "./keys";
import type { ObjectStore } from "./object-store";
import { DAY_MS } from "@/lib/time";

/** Objects younger than this are left alone: an upload or ingest may still be running. */
export const ORPHAN_AGE_MS = DAY_MS;

export interface SweepResult {
  uploadsDeleted: number;
  imagesDeleted: number;
  avatarsDeleted: number;
  documentsDeleted: number;
}

/**
 * Deletes storage nobody references (plan §9 "cleanup of orphaned uploads"):
 * - temporary uploads older than 24 hours (finalize never ran); since prompt `free-tier-hosting`
 *   only verification documents use them
 * - public variants older than 24 hours whose photo row is gone: a failed delete or insert, or the
 *   one or two variants a half-finished browser upload left behind
 * - avatar variants older than 24 hours that no lister profile points at (prompt lister-avatars)
 * - verification documents older than 24 hours with no document row (prompt S12 decision 6)
 * S9 calls this from a QStash job. `referencedBaseKeys` / `referencedAvatarKeys` return which base
 * keys are still in use.
 */
export async function sweepOrphans(args: {
  publicStore: ObjectStore;
  privateStore: ObjectStore;
  referencedBaseKeys: (baseKeys: string[]) => Promise<Set<string>>;
  referencedAvatarKeys: (baseKeys: string[]) => Promise<Set<string>>;
  /** Which verification document keys still have a row; omit to skip the documents sweep. */
  referencedDocumentKeys?: (keys: string[]) => Promise<Set<string>>;
  now?: Date;
}): Promise<SweepResult> {
  const cutoff = (args.now ?? new Date()).getTime() - ORPHAN_AGE_MS;
  const isOld = (lastModified: Date) => lastModified.getTime() < cutoff;

  const staleUploads = (await args.privateStore.list(UPLOADS_PREFIX)).filter((o) => isOld(o.lastModified));
  await args.privateStore.delete(staleUploads.map((o) => o.key));

  /** Deletes old public variants under `prefix` whose base key is no longer referenced. */
  async function sweepPublic(
    prefix: string,
    baseKeyOf: (key: string) => string | null,
    referencedKeys: (baseKeys: string[]) => Promise<Set<string>>,
  ): Promise<number> {
    const oldVariants = (await args.publicStore.list(prefix)).filter((o) => isOld(o.lastModified));
    const baseKeys = [...new Set(oldVariants.map((o) => baseKeyOf(o.key)).filter((k): k is string => k !== null))];
    const referenced = baseKeys.length > 0 ? await referencedKeys(baseKeys) : new Set<string>();
    const orphaned = oldVariants.filter((o) => {
      const base = baseKeyOf(o.key);
      return base !== null && !referenced.has(base);
    });
    await args.publicStore.delete(orphaned.map((o) => o.key));
    return orphaned.length;
  }

  const imagesDeleted = await sweepPublic(LISTINGS_PREFIX, baseKeyOfVariant, args.referencedBaseKeys);
  const avatarsDeleted = await sweepPublic(AVATARS_PREFIX, baseKeyOfAvatarVariant, args.referencedAvatarKeys);

  let documentsDeleted = 0;
  if (args.referencedDocumentKeys) {
    const oldDocuments = (await args.privateStore.list(VERIFICATION_PREFIX)).filter((o) => isOld(o.lastModified));
    const keys = oldDocuments.map((o) => o.key);
    const referenced = keys.length > 0 ? await args.referencedDocumentKeys(keys) : new Set<string>();
    const orphaned = keys.filter((key) => !referenced.has(key));
    await args.privateStore.delete(orphaned);
    documentsDeleted = orphaned.length;
  }
  return { uploadsDeleted: staleUploads.length, imagesDeleted, avatarsDeleted, documentsDeleted };
}
