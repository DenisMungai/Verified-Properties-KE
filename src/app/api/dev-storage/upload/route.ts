import { getDevStorageSecret, getPrivateStore, getPublicStore } from "@/lib/storage";
import { verifyUploadToken } from "@/lib/storage/dev-disk";
import { AVATARS_PREFIX, LISTINGS_PREFIX, UPLOADS_PREFIX } from "@/lib/storage/keys";
import { MAX_UPLOAD_BYTES } from "@/lib/storage/limits";
import { readCapped, TooLargeError } from "@/lib/storage/object-store";
import { MAX_DOCUMENT_BYTES } from "@/lib/verification/rules";

/**
 * Development stand-in for a presigned PUT (prompt S4 decision 2). Accepts exactly the bucket, key,
 * content type and length signed into the token. 404 in production and whenever object storage is
 * set up.
 *
 * Since prompt `free-tier-hosting` the browser also PUTs finished WebP variants straight to their
 * final public keys, so the public bucket accepts uploads too — but only under the two prefixes
 * whose keys the server generates.
 */

/** Which prefixes each bucket will accept a signed upload for. */
const ALLOWED_PREFIXES = {
  private: [UPLOADS_PREFIX],
  public: [LISTINGS_PREFIX, AVATARS_PREFIX],
} as const;

export async function PUT(request: Request): Promise<Response> {
  const secret = getDevStorageSecret();
  if (!secret) return new Response(null, { status: 404 });

  const grant = verifyUploadToken(new URL(request.url).searchParams.get("t") ?? "", secret);
  if (!grant || !ALLOWED_PREFIXES[grant.bucket].some((prefix) => grant.key.startsWith(prefix))) {
    return new Response("Upload link is invalid or expired.", { status: 403 });
  }
  if (request.headers.get("content-type") !== grant.contentType) {
    return new Response("Content type does not match.", { status: 403 });
  }
  if (Number(request.headers.get("content-length")) !== grant.contentLength || !request.body) {
    return new Response("Content length does not match.", { status: 403 });
  }

  let body: Buffer;
  try {
    // Node's web ReadableStream is async-iterable; the DOM lib types don't say so.
    const stream = request.body as unknown as AsyncIterable<Uint8Array>;
    body = await readCapped(stream, Math.min(grant.contentLength, Math.max(MAX_UPLOAD_BYTES, MAX_DOCUMENT_BYTES)));
  } catch (error) {
    if (error instanceof TooLargeError) return new Response("Too large.", { status: 413 });
    throw error;
  }
  if (body.length !== grant.contentLength) return new Response("Content length does not match.", { status: 400 });

  if (grant.bucket === "public") await getPublicStore().put(grant.key, body, grant.contentType, grant.cacheControl);
  else await getPrivateStore().put(grant.key, body, grant.contentType);
  return new Response(null, { status: 200 });
}
