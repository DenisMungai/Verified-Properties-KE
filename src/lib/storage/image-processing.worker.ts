import "server-only";
import decodeJpeg, { init as initJpegDecoder } from "@jsquash/jpeg/decode";
import decodePng, { init as initPngDecoder } from "@jsquash/png/decode";
import decodeWebp, { init as initWebpDecoder } from "@jsquash/webp/decode";
import encodeWebp, { init as initWebpEncoder } from "@jsquash/webp/encode";
import resize, { initResize } from "@jsquash/resize";
import jpegDecoderWasm from "@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm?module";
import pngDecoderWasm from "@jsquash/png/codec/pkg/squoosh_png_bg.wasm?module";
import webpDecoderWasm from "@jsquash/webp/codec/dec/webp_dec.wasm?module";
import webpEncoderWasm from "@jsquash/webp/codec/enc/webp_enc.wasm?module";
import resizeWasm from "@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm?module";
import {
  AVATAR_SIZES,
  MIN_AVATAR_SIDE,
  MIN_PHOTO_HEIGHT,
  MAX_WORKER_INPUT_PIXELS,
  MAX_WORKER_MEGAPIXELS,
  MIN_PHOTO_WIDTH,
  VARIANT_WIDTHS,
  type AvatarSize,
  type VariantWidth,
} from "./limits";
import { ensureImageData } from "./image-data-polyfill";


export type DetectedType = "jpeg" | "png" | "webp";

export class ImageRejectedError extends Error {
  constructor(public readonly reason: string) {
    super(reason);
    this.name = "ImageRejectedError";
  }
}

export const REJECT_MESSAGES = {
  type: "Upload a JPEG, PNG or WebP photo.",
  size: "Photos must be 8 MB or smaller.",
  dimensions: `Photos must be at least ${MIN_PHOTO_WIDTH} × ${MIN_PHOTO_HEIGHT} pixels.`,
  pixelLimit: `Photos must be ${MAX_WORKER_MEGAPIXELS} megapixels or smaller.`,
  unreadable: "That image could not be read. Try exporting it as a JPEG.",
  avatarDimensions: `Profile photos must be at least ${MIN_AVATAR_SIDE} × ${MIN_AVATAR_SIDE} pixels.`,
} as const;

export interface ProcessedVariant {
  width: VariantWidth;
  body: Buffer;
  pixelWidth: number;
  pixelHeight: number;
}

export interface ProcessedImage {
  variants: ProcessedVariant[];
  width: number;
  height: number;
}

export interface ProcessedAvatarVariant {
  size: AvatarSize;
  body: Buffer;
}

function detectImageType(buf: Uint8Array): DetectedType | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length >= 24 && png.every((byte, i) => buf[i] === byte)) return "png";
  if (buf.length >= 12 && ascii(buf, 0, 4) === "RIFF" && ascii(buf, 8, 12) === "WEBP") return "webp";
  return null;
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  let value = "";
  for (let i = start; i < end && i < bytes.length; i++) value += String.fromCharCode(bytes[i]!);
  return value;
}

/** Read dimensions before decoding so a small decompression bomb cannot exhaust Worker memory. */
function encodedDimensions(bytes: Uint8Array, type: DetectedType): { width: number; height: number } | null {
  if (type === "png") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (type === "jpeg") {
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

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const kind = ascii(bytes, offset, offset + 4);
    const length = new DataView(bytes.buffer, bytes.byteOffset + offset + 4, 4).getUint32(0, true);
    const start = offset + 8;
    if (start + length > bytes.length) return null;
    if (kind === "VP8X" && length >= 10) {
      return {
        width: 1 + bytes[start + 4]! + (bytes[start + 5]! << 8) + (bytes[start + 6]! << 16),
        height: 1 + bytes[start + 7]! + (bytes[start + 8]! << 8) + (bytes[start + 9]! << 16),
      };
    }
    if (kind === "VP8L" && length >= 5 && bytes[start] === 0x2f) {
      return {
        width: 1 + (((bytes[start + 2]! & 0x3f) << 8) | bytes[start + 1]!),
        height: 1 + (((bytes[start + 4]! & 0x0f) << 10) | (bytes[start + 3]! << 2) | ((bytes[start + 2]! & 0xc0) >> 6)),
      };
    }
    if (kind === "VP8 " && length >= 10 && bytes[start + 3] === 0x9d && bytes[start + 4] === 0x01 && bytes[start + 5] === 0x2a) {
      return {
        width: ((bytes[start + 7]! & 0x3f) << 8) | bytes[start + 6]!,
        height: ((bytes[start + 9]! & 0x3f) << 8) | bytes[start + 8]!,
      };
    }
    offset = start + length + (length % 2);
  }
  return null;
}

function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

let codecsReady: Promise<void> | undefined;

function initializeCodecs(): Promise<void> {
  ensureImageData();
  codecsReady ??= Promise.all([
    initJpegDecoder(jpegDecoderWasm),
    initPngDecoder(pngDecoderWasm),
    initWebpDecoder(webpDecoderWasm),
    initWebpEncoder(webpEncoderWasm),
    initResize(resizeWasm),
  ]).then(() => undefined);
  return codecsReady;
}

async function decode(bytes: Uint8Array, type: DetectedType): Promise<ImageData> {
  await initializeCodecs();
  const buffer = arrayBuffer(bytes);
  if (type === "jpeg") return decodeJpeg(buffer, { preserveOrientation: true });
  if (type === "png") return decodePng(buffer);
  return decodeWebp(buffer);
}

function checkedInput(bytes: Uint8Array): { type: DetectedType; dimensions: { width: number; height: number } } {
  const type = detectImageType(bytes);
  if (!type) throw new ImageRejectedError(REJECT_MESSAGES.type);
  const dimensions = encodedDimensions(bytes, type);
  if (!dimensions || dimensions.width < 1 || dimensions.height < 1) throw new ImageRejectedError(REJECT_MESSAGES.unreadable);
  if (dimensions.width * dimensions.height > MAX_WORKER_INPUT_PIXELS) {
    throw new ImageRejectedError(REJECT_MESSAGES.pixelLimit);
  }
  return { type, dimensions };
}

function assertDecodedSize(image: ImageData): void {
  if (image.width < 1 || image.height < 1 || image.width * image.height > MAX_WORKER_INPUT_PIXELS) {
    throw new ImageRejectedError(REJECT_MESSAGES.pixelLimit);
  }
}

function dimensionsInside(width: number, height: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function webpVariant(image: ImageData, width: number, height: number, quality: number): Promise<Buffer> {
  const resized = await resize(image, { width, height, method: "lanczos3", fitMethod: "stretch", premultiply: true, linearRGB: true });
  return Buffer.from(await encodeWebp(resized, { quality }));
}

export async function processImage(input: Uint8Array): Promise<ProcessedImage> {
  const { type } = checkedInput(input);
  try {
    const image = await decode(input, type);
    assertDecodedSize(image);
    if (image.width < MIN_PHOTO_WIDTH || image.height < MIN_PHOTO_HEIGHT) {
      throw new ImageRejectedError(REJECT_MESSAGES.dimensions);
    }
    const largest = dimensionsInside(image.width, image.height, VARIANT_WIDTHS.at(-1)!);
    const variants: ProcessedVariant[] = [];
    for (const width of VARIANT_WIDTHS) {
      const size = dimensionsInside(image.width, image.height, width);
      variants.push({
        width,
        body: await webpVariant(image, size.width, size.height, width === 480 ? 75 : 80),
        pixelWidth: size.width,
        pixelHeight: size.height,
      });
    }
    return { variants, ...largest };
  } catch (error) {
    if (error instanceof ImageRejectedError) throw error;
    throw new ImageRejectedError(REJECT_MESSAGES.unreadable);
  }
}

function centerCrop(image: ImageData): ImageData {
  const side = Math.min(image.width, image.height);
  const left = Math.floor((image.width - side) / 2);
  const top = Math.floor((image.height - side) / 2);
  const pixels = new Uint8ClampedArray(side * side * 4);
  for (let row = 0; row < side; row++) {
    const from = ((top + row) * image.width + left) * 4;
    pixels.set(image.data.subarray(from, from + side * 4), row * side * 4);
  }
  return new ImageData(pixels, side, side);
}

export async function processAvatar(input: Uint8Array): Promise<ProcessedAvatarVariant[]> {
  const { type } = checkedInput(input);
  try {
    const image = await decode(input, type);
    assertDecodedSize(image);
    if (Math.min(image.width, image.height) < MIN_AVATAR_SIDE) {
      throw new ImageRejectedError(REJECT_MESSAGES.avatarDimensions);
    }
    const crop = centerCrop(image);
    const variants: ProcessedAvatarVariant[] = [];
    for (const size of AVATAR_SIZES) {
      variants.push({ size, body: await webpVariant(crop, size, size, 80) });
    }
    return variants;
  } catch (error) {
    if (error instanceof ImageRejectedError) throw error;
    throw new ImageRejectedError(REJECT_MESSAGES.unreadable);
  }
}
