import "server-only";
import { DOCUMENT_REJECT_MESSAGES, type DocumentMime } from "./rules";
import { sniffDocumentType } from "./sniff";

/**
 * Checking an uploaded verification document (prompt S12 decisions 1 and 6, revised by prompt
 * `free-tier-hosting` decision 8).
 *
 * Nothing here decodes: a request must fit inside Cloudflare Workers Free's 10 ms CPU budget. The
 * real type is still read from the first bytes, and a PDF must still end like one. Image documents
 * are re-encoded to JPEG in the browser, which is what now drops their EXIF and GPS data; the bytes
 * that arrive are stored as they are. Verification documents stay in the private bucket and are
 * reached only through short-lived presigned URLs, so an image whose payload is not what its
 * signature claims is never served to the public.
 */

export class DocumentRejectedError extends Error {
  constructor(public readonly userMessage: string) {
    super(userMessage);
    this.name = "DocumentRejectedError";
  }
}

export interface CleanDocument {
  body: Buffer;
  contentType: DocumentMime;
}

export async function cleanDocument(raw: Buffer): Promise<CleanDocument> {
  if (raw.length === 0) throw new DocumentRejectedError(DOCUMENT_REJECT_MESSAGES.empty);
  const type = sniffDocumentType(raw);
  if (!type) throw new DocumentRejectedError(DOCUMENT_REJECT_MESSAGES.type);
  if (type === "application/pdf") {
    // A PDF must also end like one; truncated uploads are refused.
    if (!raw.subarray(Math.max(0, raw.length - 1024)).toString("latin1").includes("%%EOF")) {
      throw new DocumentRejectedError(DOCUMENT_REJECT_MESSAGES.unreadable);
    }
  }
  return { body: raw, contentType: type };
}
