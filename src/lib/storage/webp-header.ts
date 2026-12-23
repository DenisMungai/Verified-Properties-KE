/**
 * WebP container parsing (prompt `free-tier-hosting` decision 4). The browser now produces the
 * stored variants, so the server never decodes an image; it reads the first bytes of each stored
 * object and takes the dimensions out of the RIFF header instead. Pure, no dependencies.
 *
 * Layout, little-endian throughout:
 *   0..3   "RIFF"   4..7  file size   8..11 "WEBP"   12..15 chunk fourCC
 *   "VP8 " lossy:    start code 9d 01 2a at 23..25, then 14-bit width and height
 *   "VP8L" lossless: signature 2f at 20, then (width-1) and (height-1) as 14 bits each
 *   "VP8X" extended: (canvas width-1) and (canvas height-1) as 24 bits each from 24
 */

/** Enough bytes for the largest of the three headers (`VP8 ` needs 30). */
export const WEBP_HEADER_BYTES = 32;

export interface WebpDimensions {
  width: number;
  height: number;
}

function ascii(buf: Uint8Array, from: number, to: number): string {
  let out = "";
  for (let i = from; i < to; i += 1) out += String.fromCharCode(buf[i]);
  return out;
}

function u24(buf: Uint8Array, at: number): number {
  return buf[at] | (buf[at + 1] << 8) | (buf[at + 2] << 16);
}

/**
 * The pixel size of a WebP container, or null when the bytes are not a WebP header this app
 * writes. Only the header is read; the compressed payload behind it is never inspected.
 */
export function readWebpDimensions(buf: Uint8Array): WebpDimensions | null {
  if (buf.length < 16) return null;
  if (ascii(buf, 0, 4) !== "RIFF" || ascii(buf, 8, 12) !== "WEBP") return null;

  switch (ascii(buf, 12, 16)) {
    case "VP8 ": {
      if (buf.length < 30) return null;
      if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
      const width = (buf[26] | (buf[27] << 8)) & 0x3fff;
      const height = (buf[28] | (buf[29] << 8)) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    case "VP8L": {
      if (buf.length < 25 || buf[20] !== 0x2f) return null;
      const bits = buf[21] | (buf[22] << 8) | (buf[23] << 16) | (buf[24] << 24);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >>> 14) & 0x3fff) + 1;
      return { width, height };
    }
    case "VP8X": {
      if (buf.length < 30) return null;
      return { width: u24(buf, 24) + 1, height: u24(buf, 27) + 1 };
    }
    default:
      return null;
  }
}
