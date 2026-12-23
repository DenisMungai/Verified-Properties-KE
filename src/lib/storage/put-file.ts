import { IMMUTABLE_CACHE } from "./limits";

/**
 * Browser side of the presigned upload flow (listing photos, avatars and verification documents).
 * Client-safe: no server imports.
 */

/** PUTs one blob to the presigned URL, reporting progress. Resolves false on any failure. */
export function putFile(
  url: string,
  body: Blob,
  onProgress: (loaded: number, total: number) => void,
  cacheControl?: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    // The signed content type; the store refuses anything else.
    xhr.setRequestHeader("Content-Type", body.type);
    // Signed too for a public variant, so the stored object carries it even though the server never
    // touches its bytes. Storage CORS must allow the cache-control request header.
    if (cacheControl) xhr.setRequestHeader("Cache-Control", cacheControl);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded, event.total);
    };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    xhr.onabort = () => resolve(false);
    xhr.send(body);
  });
}

/** One upload: the URL the server signed and the blob the browser encoded for it. */
export interface VariantPut {
  url: string;
  blob: Blob;
}

/**
 * PUTs every variant of one image, reporting a single percentage across all of them. Stops at the
 * first failure: finalize is then never called, and whatever landed is removed by the orphan sweep.
 */
export async function putVariants(uploads: VariantPut[], onProgress: (percent: number) => void): Promise<boolean> {
  const total = uploads.reduce((sum, upload) => sum + upload.blob.size, 0);
  const sent = uploads.map(() => 0);
  const report = () => {
    if (total > 0) onProgress(Math.min(100, Math.round((sent.reduce((a, b) => a + b, 0) / total) * 100)));
  };

  for (const [index, upload] of uploads.entries()) {
    const ok = await putFile(
      upload.url,
      upload.blob,
      (loaded) => {
        sent[index] = Math.min(loaded, upload.blob.size);
        report();
      },
      IMMUTABLE_CACHE,
    );
    if (!ok) return false;
    sent[index] = upload.blob.size;
    report();
  }
  return true;
}
