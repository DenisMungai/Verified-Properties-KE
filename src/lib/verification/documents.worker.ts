import "server-only";
import decodeJpeg, { init as initJpegDecoder } from "@jsquash/jpeg/decode";
import encodeJpeg, { init as initJpegEncoder } from "@jsquash/jpeg/encode";
import decodePng, { init as initPngDecoder } from "@jsquash/png/decode";
import encodePng, { init as initPngEncoder } from "@jsquash/png/encode";
import jpegDecoderWasm from "@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm?module";
import jpegEncoderWasm from "@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm?module";
import pngDecoderWasm from "@jsquash/png/codec/pkg/squoosh_png_bg.wasm?module";
import pngEncoderWasm from "@jsquash/png/codec/pkg/squoosh_png_bg.wasm?module";
import { MAX_WORKER_INPUT_PIXELS } from "@/lib/storage/limits";
import { ensureImageData } from "@/lib/storage/image-data-polyfill";
import { DOCUMENT_REJECT_MESSAGES, type DocumentMime } from "./rules";
import { sniffDocumentType } from "./sniff";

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

let codecsReady: Promise<void> | undefined;

function initializeCodecs(): Promise<void> {
  ensureImageData();
  codecsReady ??= Promise.all([
    initJpegDecoder(jpegDecoderWasm),
    initJpegEncoder(jpegEncoderWasm),
    initPngDecoder(pngDecoderWasm),
    initPngEncoder(pngEncoderWasm),
  ]).then(() => undefined);
  return codecsReady;
}

function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function jpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++]!;
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (length < 2 || offset + length > bytes.length) return null;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      return {
        height: (bytes[offset + 3]! << 8) | bytes[offset + 4]!,
        width: (bytes[offset + 5]! << 8) | bytes[offset + 6]!,
      };
    }
    offset += length;
  }
  return null;
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

export async function cleanDocument(raw: Buffer): Promise<CleanDocument> {
  if (raw.length === 0) throw new DocumentRejectedError(DOCUMENT_REJECT_MESSAGES.empty);
  const type = sniffDocumentType(raw);
  if (!type) throw new DocumentRejectedError(DOCUMENT_REJECT_MESSAGES.type);
  if (type === "application/pdf") {
    if (!raw.subarray(Math.max(0, raw.length - 1024)).toString("latin1").includes("%%EOF")) {
      throw new DocumentRejectedError(DOCUMENT_REJECT_MESSAGES.unreadable);
    }
    return { body: raw, contentType: type };
  }

  const dimensions = type === "image/jpeg" ? jpegDimensions(raw) : pngDimensions(raw);
  if (!dimensions || dimensions.width < 1 || dimensions.height < 1 ||
      dimensions.width * dimensions.height > MAX_WORKER_INPUT_PIXELS) {
    throw new DocumentRejectedError(DOCUMENT_REJECT_MESSAGES.pixelLimit);
  }

  try {
    await initializeCodecs();
    const data = arrayBuffer(raw);
    if (type === "image/jpeg") {
      const image = await decodeJpeg(data, { preserveOrientation: true });
      if (image.width * image.height > MAX_WORKER_INPUT_PIXELS) {
        throw new DocumentRejectedError(DOCUMENT_REJECT_MESSAGES.pixelLimit);
      }
      return { body: Buffer.from(await encodeJpeg(image, { quality: 90 })), contentType: type };
    }
    const image = await decodePng(data);
    if (image.width * image.height > MAX_WORKER_INPUT_PIXELS) {
      throw new DocumentRejectedError(DOCUMENT_REJECT_MESSAGES.pixelLimit);
    }
    return { body: Buffer.from(await encodePng(image)), contentType: type };
  } catch (error) {
    if (error instanceof DocumentRejectedError) throw error;
    throw new DocumentRejectedError(DOCUMENT_REJECT_MESSAGES.unreadable);
  }
}

export type { DocumentMime };
