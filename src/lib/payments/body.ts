/**
 * Reading a payment webhook's body (prompt S5 decisions 3 and 4). Pure apart from reading the
 * request, so the 400/413 rules are unit-tested. A signed webhook needs the exact bytes, so the
 * raw reader is what callers use; nothing here parses JSON.
 */

/** Gateway webhooks are a few KB; anything bigger is not from the gateway. */
export const MAX_CALLBACK_BYTES = 32 * 1024;

export type RawBodyResult = { ok: true; raw: Buffer } | { ok: false; status: 400 | 413 };

/** Reads at most `maxBytes` of the body as bytes (signed webhooks need the exact bytes). */
export async function readRawBody(request: Request, maxBytes = MAX_CALLBACK_BYTES): Promise<RawBodyResult> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return { ok: false, status: 413 };
  if (!request.body) return { ok: false, status: 400 };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return { ok: false, status: 413 };
    }
    chunks.push(value);
  }
  return { ok: true, raw: Buffer.concat(chunks) };
}
