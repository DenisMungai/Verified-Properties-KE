import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/test/memory-store";
import { processAvatar, processImage } from "./image-processing";
import {
  deleteAvatarObjects,
  deleteImageObjects,
  finalizeAvatarVariants,
  finalizePhotoVariants,
  UploadError,
} from "./ingest";
import { avatarVariantKeys, newAvatarBaseKey, newImageBaseKey, variantKeys } from "./keys";
import { MAX_VARIANT_BYTES, REJECT_MESSAGES, variantSuffix } from "./limits";

/**
 * Finalize validates objects the browser uploaded straight to their final keys (prompt
 * `free-tier-hosting` decisions 2–4). The variants here are produced with sharp, which is the same
 * shape the browser encoder writes — so these tests also pin that the kept server-side fallback
 * produces variants the validator accepts.
 */

const listingId = "6e3207db-4285-46de-bc83-152f69563115";
const otherListingId = "11111111-2222-4333-8444-555555555555";

const photo = (width = 1200, height = 900) =>
  sharp({ create: { width, height, channels: 3, background: "#14833B" } })
    .jpeg()
    .toBuffer();

async function storedPhoto(width?: number, height?: number) {
  const publicStore = createMemoryStore();
  const baseKey = newImageBaseKey(listingId);
  const processed = await processImage(await photo(width, height));
  for (const variant of processed.variants) {
    await publicStore.put(`${baseKey}${variantSuffix(variant.width)}`, variant.body, "image/webp");
  }
  return { publicStore, baseKey };
}

describe("finalizePhotoVariants", () => {
  it("accepts the stored variants and reports the largest one's size", async () => {
    const { publicStore, baseKey } = await storedPhoto();
    const result = await finalizePhotoVariants({ publicStore, listingId, baseKey });

    expect(result).toEqual({ baseKey, width: 1200, height: 900 });
    expect([...publicStore.objects.keys()].sort()).toEqual(variantKeys(baseKey).sort());
  });

  it("refuses a base key for another listing and leaves its objects alone", async () => {
    const { publicStore, baseKey } = await storedPhoto();
    await expect(finalizePhotoVariants({ publicStore, listingId: otherListingId, baseKey })).rejects.toBeInstanceOf(
      UploadError,
    );
    expect(publicStore.objects.size).toBe(3);
  });

  it("refuses a missing variant and deletes the ones that did land", async () => {
    const { publicStore, baseKey } = await storedPhoto();
    await publicStore.delete([`${baseKey}${variantSuffix(960)}`]);

    await expect(finalizePhotoVariants({ publicStore, listingId, baseKey })).rejects.toEqual(
      new UploadError(REJECT_MESSAGES.incomplete),
    );
    expect(publicStore.objects.size).toBe(0);
  });

  it("refuses a wrong content type, an oversized object and a body that is not WebP", async () => {
    const wrongType = await storedPhoto();
    const key = `${wrongType.baseKey}${variantSuffix(480)}`;
    await wrongType.publicStore.put(key, wrongType.publicStore.objects.get(key)!.body, "text/html");
    await expect(
      finalizePhotoVariants({ publicStore: wrongType.publicStore, listingId, baseKey: wrongType.baseKey }),
    ).rejects.toEqual(new UploadError(REJECT_MESSAGES.incomplete));
    expect(wrongType.publicStore.objects.size).toBe(0);

    const oversized = await storedPhoto();
    await oversized.publicStore.put(
      `${oversized.baseKey}${variantSuffix(480)}`,
      Buffer.alloc(MAX_VARIANT_BYTES + 1),
      "image/webp",
    );
    await expect(
      finalizePhotoVariants({ publicStore: oversized.publicStore, listingId, baseKey: oversized.baseKey }),
    ).rejects.toEqual(new UploadError(REJECT_MESSAGES.incomplete));
    expect(oversized.publicStore.objects.size).toBe(0);

    const notWebp = await storedPhoto();
    await notWebp.publicStore.put(
      `${notWebp.baseKey}${variantSuffix(480)}`,
      Buffer.from("<html>not an image at all</html>"),
      "image/webp",
    );
    await expect(
      finalizePhotoVariants({ publicStore: notWebp.publicStore, listingId, baseKey: notWebp.baseKey }),
    ).rejects.toEqual(new UploadError(REJECT_MESSAGES.unreadable));
    expect(notWebp.publicStore.objects.size).toBe(0);
  });

  it("refuses a photo whose largest variant is under the minimum size", async () => {
    const publicStore = createMemoryStore();
    const baseKey = newImageBaseKey(listingId);
    const small = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#14833B" } })
      .webp()
      .toBuffer();
    for (const key of variantKeys(baseKey)) await publicStore.put(key, small, "image/webp");

    await expect(finalizePhotoVariants({ publicStore, listingId, baseKey })).rejects.toEqual(
      new UploadError(REJECT_MESSAGES.dimensions),
    );
    expect(publicStore.objects.size).toBe(0);
  });

  it("refuses a variant larger than the width it was signed for", async () => {
    const { publicStore, baseKey } = await storedPhoto();
    const big = await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#14833B" } })
      .webp()
      .toBuffer();
    await publicStore.put(`${baseKey}${variantSuffix(480)}`, big, "image/webp");

    await expect(finalizePhotoVariants({ publicStore, listingId, baseKey })).rejects.toEqual(
      new UploadError(REJECT_MESSAGES.incomplete),
    );
    expect(publicStore.objects.size).toBe(0);
  });

  it("deleteImageObjects removes every variant", async () => {
    const { publicStore, baseKey } = await storedPhoto();
    await deleteImageObjects(publicStore, baseKey);
    expect(publicStore.objects.size).toBe(0);
  });
});

describe("finalizeAvatarVariants", () => {
  async function storedAvatar(owner = "u_owner") {
    const publicStore = createMemoryStore();
    const baseKey = newAvatarBaseKey(owner);
    for (const variant of await processAvatar(await photo())) {
      await publicStore.put(`${baseKey}${variantSuffix(variant.size)}`, variant.body, "image/webp");
    }
    return { publicStore, baseKey };
  }

  it("accepts both squares under the owner's own prefix", async () => {
    const { publicStore, baseKey } = await storedAvatar();
    await expect(finalizeAvatarVariants({ publicStore, userId: "u_owner", baseKey })).resolves.toBe(baseKey);
    expect([...publicStore.objects.keys()].sort()).toEqual(avatarVariantKeys(baseKey).sort());

    await deleteAvatarObjects(publicStore, baseKey);
    expect(publicStore.objects.size).toBe(0);
  });

  it("refuses another owner's base key and a listing base key, leaving the objects alone", async () => {
    const { publicStore, baseKey } = await storedAvatar();
    await expect(finalizeAvatarVariants({ publicStore, userId: "u_stranger", baseKey })).rejects.toBeInstanceOf(UploadError);
    await expect(
      finalizeAvatarVariants({ publicStore, userId: "u_owner", baseKey: newImageBaseKey(listingId) }),
    ).rejects.toBeInstanceOf(UploadError);
    expect(publicStore.objects.size).toBe(2);
  });

  it("refuses a stored square under the minimum side and deletes both variants", async () => {
    const publicStore = createMemoryStore();
    const baseKey = newAvatarBaseKey("u_owner");
    const tiny = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#14833B" } })
      .webp()
      .toBuffer();
    for (const key of avatarVariantKeys(baseKey)) await publicStore.put(key, tiny, "image/webp");

    await expect(finalizeAvatarVariants({ publicStore, userId: "u_owner", baseKey })).rejects.toEqual(
      new UploadError(REJECT_MESSAGES.avatarDimensions),
    );
    expect(publicStore.objects.size).toBe(0);
  });
});
