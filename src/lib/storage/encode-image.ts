/**
 * Browser-side image encoding (prompt `free-tier-hosting` part A). Cloudflare Workers Free allows
 * 10 ms of CPU per request, which is nowhere near enough to decode a photograph, so the browser
 * now produces the exact variants the server expects and the server only inspects the containers.
 *
 * Client-safe: no server imports. Two properties `sharp().rotate()` used to give us are kept here:
 * `createImageBitmap(file, { imageOrientation: "from-image" })` applies the EXIF orientation, and
 * re-encoding through a canvas drops EXIF, GPS and camera data.
 */
import {
  AVATAR_QUALITY,
  AVATAR_SIZES,
  MAX_INPUT_PIXELS,
  MAX_UPLOAD_BYTES,
  MIN_AVATAR_SIDE,
  MIN_PHOTO_HEIGHT,
  MIN_PHOTO_WIDTH,
  REJECT_MESSAGES,
  VARIANT_WIDTHS,
  isImageMime,
  variantQuality,
  type AvatarSize,
  type VariantWidth,
} from "./limits";

/** Carries the words to show the person; every caller surfaces `userMessage` unchanged. */
export class EncodeError extends Error {
  constructor(public readonly userMessage: string) {
    super(userMessage);
    this.name = "EncodeError";
  }
}

export interface EncodedVariant {
  width: VariantWidth;
  blob: Blob;
  pixelWidth: number;
  pixelHeight: number;
}

export interface EncodedPhoto {
  variants: EncodedVariant[];
  /** Size of the largest variant, stored on the image row. */
  width: number;
  height: number;
}

export interface EncodedAvatar {
  size: AvatarSize;
  blob: Blob;
}

interface Decoded {
  source: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

/* --------------------------------- decoding --------------------------------- */

function decodeWithImgElement(file: File): Promise<Decoded> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) {
        URL.revokeObjectURL(url);
        reject(new EncodeError(REJECT_MESSAGES.unreadable));
        return;
      }
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        close: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new EncodeError(REJECT_MESSAGES.unreadable));
    };
    img.src = url;
  });
}

/**
 * Decodes with the EXIF orientation applied. `<img>` is the fallback for builds whose
 * `createImageBitmap` rejects the options object; browsers apply the orientation there too.
 */
async function decodeImage(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Options unsupported, or this build can't decode the file: try the element instead.
    }
  }
  return decodeWithImgElement(file);
}

/** What can only be known once the image is decoded. */
function checkPixels(decoded: Decoded): void {
  if (decoded.width * decoded.height > MAX_INPUT_PIXELS) throw new EncodeError(REJECT_MESSAGES.pixelLimit);
}

/** What the file says about itself, in the order the messages should be shown. */
function checkFile(file: File): void {
  if (!isImageMime(file.type)) throw new EncodeError(REJECT_MESSAGES.type);
  if (file.size === 0) throw new EncodeError(REJECT_MESSAGES.unreadable);
  if (file.size > MAX_UPLOAD_BYTES) throw new EncodeError(REJECT_MESSAGES.size);
}

/* --------------------------------- encoding --------------------------------- */

type Surface = OffscreenCanvas | HTMLCanvasElement;

function createSurface(width: number, height: number): Surface {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function contextOf(surface: Surface): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D {
  const context = surface.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) throw new EncodeError(REJECT_MESSAGES.unsupportedBrowser);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  return context;
}

function toBlob(surface: Surface, type: string, quality: number): Promise<Blob> {
  if ("convertToBlob" in surface) return surface.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => {
    surface.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new EncodeError(REJECT_MESSAGES.unsupportedBrowser))),
      type,
      quality,
    );
  });
}

/**
 * Some older builds ignore the requested type and hand back a PNG. Uploading that would only fail
 * later on the server, so stop here with words the person can act on (decision 7).
 */
async function encodeSurface(surface: Surface, type: string, quality: number): Promise<Blob> {
  const blob = await toBlob(surface, type, quality);
  if (blob.type !== type) throw new EncodeError(REJECT_MESSAGES.unsupportedBrowser);
  if (blob.size === 0) throw new EncodeError(REJECT_MESSAGES.unsupportedBrowser);
  return blob;
}

/** Fits inside a `target × target` box, never enlarging — the same rule sharp's `inside` used. */
function fitInside(width: number, height: number, target: number): { width: number; height: number } {
  const scale = Math.min(1, target / width, target / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/* ---------------------------------- photos ---------------------------------- */

/**
 * The WebP variants of one listing photo, largest first internally so each smaller size is drawn
 * from the one above it rather than from the full-size bitmap: fewer pixels to walk and smoother
 * downscaling. Returned smallest first, matching `VARIANT_WIDTHS`.
 *
 * The minimum-size rule is checked against the largest variant, exactly as the server re-checks it
 * after the upload, so what the browser accepts and what finalize accepts can never disagree.
 */
export async function encodePhoto(file: File): Promise<EncodedPhoto> {
  checkFile(file);
  const decoded = await decodeImage(file);
  try {
    checkPixels(decoded);
    const descending = [...VARIANT_WIDTHS].reverse();
    const largest = fitInside(decoded.width, decoded.height, descending[0]);
    if (largest.width < MIN_PHOTO_WIDTH || largest.height < MIN_PHOTO_HEIGHT) {
      throw new EncodeError(REJECT_MESSAGES.dimensions);
    }

    const variants: EncodedVariant[] = [];
    let previous: { surface: Surface; width: number; height: number } | null = null;
    for (const width of descending) {
      const size = fitInside(decoded.width, decoded.height, width);
      const surface = createSurface(size.width, size.height);
      const context = contextOf(surface);
      if (previous) context.drawImage(previous.surface as CanvasImageSource, 0, 0, size.width, size.height);
      else context.drawImage(decoded.source, 0, 0, size.width, size.height);
      const blob = await encodeSurface(surface, "image/webp", variantQuality(width));
      variants.push({ width, blob, pixelWidth: size.width, pixelHeight: size.height });
      previous = { surface, width: size.width, height: size.height };
    }
    variants.reverse();
    const biggest = variants[variants.length - 1];
    return { variants, width: biggest.pixelWidth, height: biggest.pixelHeight };
  } finally {
    decoded.close();
  }
}

/* ---------------------------------- avatars --------------------------------- */

/** Centre-cropped WebP squares for a profile photo or an agency logo, smallest first. */
export async function encodeAvatar(file: File): Promise<EncodedAvatar[]> {
  checkFile(file);
  const decoded = await decodeImage(file);
  try {
    checkPixels(decoded);
    const side = Math.min(decoded.width, decoded.height);
    if (side < MIN_AVATAR_SIDE) throw new EncodeError(REJECT_MESSAGES.avatarDimensions);
    const sx = Math.floor((decoded.width - side) / 2);
    const sy = Math.floor((decoded.height - side) / 2);

    const variants: EncodedAvatar[] = [];
    for (const size of AVATAR_SIZES) {
      const surface = createSurface(size, size);
      contextOf(surface).drawImage(decoded.source, sx, sy, side, side, 0, 0, size, size);
      variants.push({ size, blob: await encodeSurface(surface, "image/webp", AVATAR_QUALITY) });
    }
    return variants;
  } finally {
    decoded.close();
  }
}

/* ----------------------------- image documents ------------------------------ */

/** Matches the quality the server's sharp path used for verification images. */
const DOCUMENT_QUALITY = 0.9;

/**
 * An image verification document, re-encoded as JPEG (decision 8) so `DOCUMENT_MIME_TYPES` and the
 * admin viewer are unchanged. Full size: a document is read, not displayed in a grid.
 */
export async function encodeDocumentImage(file: File): Promise<Blob> {
  const decoded = await decodeImage(file);
  try {
    checkPixels(decoded);
    const surface = createSurface(decoded.width, decoded.height);
    contextOf(surface).drawImage(decoded.source, 0, 0, decoded.width, decoded.height);
    return await encodeSurface(surface, "image/jpeg", DOCUMENT_QUALITY);
  } finally {
    decoded.close();
  }
}
