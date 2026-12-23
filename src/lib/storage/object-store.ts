import { IMMUTABLE_CACHE } from "./limits";

export { IMMUTABLE_CACHE };

/**
 * The object storage the app needs. An S3-compatible store (Neon Object Storage) implements it
 * when configured, a local-disk store in development without it, and an in-memory store in tests.
 */
export interface StoredObject {
  key: string;
  lastModified: Date;
}

/** What `head` reports about one stored object: never its bytes. */
export interface ObjectHead {
  size: number;
  /** Null when the store kept none; S3-compatible stores always return what was signed. */
  contentType: string | null;
}

export interface ObjectStore {
  /**
   * A URL the browser can PUT one object to. Key, content type and length are all fixed, and so is
   * `cacheControl` when given: the browser must send it as a header, so a public variant carries
   * `IMMUTABLE_CACHE` even though the server never touches its bytes.
   */
  presignPut(
    key: string,
    contentType: string,
    contentLength: number,
    expiresInSeconds: number,
    cacheControl?: string,
  ): Promise<string>;
  /**
   * A short-lived URL to read one private object (S12: admins viewing verification documents).
   * Served inline with the stored content type, never cached.
   */
  presignGet(key: string, expiresInSeconds: number): Promise<string>;
  /** Null when the object is missing; throws TooLargeError once it passes `maxBytes`. */
  get(key: string, maxBytes: number): Promise<Buffer | null>;
  /**
   * Size and content type of one object without reading it, or null when it is missing. Used to
   * validate variants the browser uploaded straight to their final keys, which is why nothing here
   * decodes (prompt `free-tier-hosting` decision 4).
   */
  head(key: string): Promise<ObjectHead | null>;
  /** The first `length` bytes of an object, or null when it is missing. Fewer if it is shorter. */
  getRange(key: string, length: number): Promise<Buffer | null>;
  put(key: string, body: Buffer, contentType: string, cacheControl?: string): Promise<void>;
  delete(keys: string[]): Promise<void>;
  list(prefix: string): Promise<StoredObject[]>;
}

export class TooLargeError extends Error {
  constructor() {
    super("Object is larger than allowed");
    this.name = "TooLargeError";
  }
}

export class StorageNotConfiguredError extends Error {
  constructor() {
    super("Photo storage is not configured");
    this.name = "StorageNotConfiguredError";
  }
}

/** Collects a streamed body, stopping as soon as it passes `maxBytes`. */
export async function readCapped(body: AsyncIterable<Uint8Array>, maxBytes: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of body) {
    total += chunk.length;
    if (total > maxBytes) throw new TooLargeError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
