import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { readWebpDimensions, WEBP_HEADER_BYTES } from "./webp-header";

/**
 * The server reads a stored variant's size out of its container instead of decoding it (prompt
 * `free-tier-hosting` decision 4), so every WebP flavour a browser can hand back must parse, and
 * anything that is not a WebP header must not.
 */

const square = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#14833B" } });

describe("readWebpDimensions", () => {
  it("reads lossy, lossless and extended WebP from the first bytes alone", async () => {
    const lossy = await square(640, 480).webp().toBuffer();
    const lossless = await square(300, 200).webp({ lossless: true }).toBuffer();
    // An alpha channel makes sharp write the extended (VP8X) container.
    const extended = await sharp({ create: { width: 128, height: 96, channels: 4, background: "#14833B80" } })
      .webp()
      .toBuffer();

    for (const [body, size] of [
      [lossy, { width: 640, height: 480 }],
      [lossless, { width: 300, height: 200 }],
      [extended, { width: 128, height: 96 }],
    ] as const) {
      expect(readWebpDimensions(body)).toEqual(size);
      // Only the header is ever fetched from storage.
      expect(readWebpDimensions(body.subarray(0, WEBP_HEADER_BYTES))).toEqual(size);
    }
  });

  it("names the chunk flavour it parsed", async () => {
    const lossy = await square(640, 480).webp().toBuffer();
    expect(lossy.subarray(12, 16).toString("latin1")).toBe("VP8 ");
    expect((await square(300, 200).webp({ lossless: true }).toBuffer()).subarray(12, 16).toString("latin1")).toBe("VP8L");
  });

  it("refuses anything that is not a WebP container", async () => {
    expect(readWebpDimensions(Buffer.from("<html>not an image at all</html>"))).toBeNull();
    expect(readWebpDimensions(await square(640, 480).jpeg().toBuffer())).toBeNull();
    expect(readWebpDimensions(await square(640, 480).png().toBuffer())).toBeNull();
    expect(readWebpDimensions(Buffer.alloc(0))).toBeNull();
    expect(readWebpDimensions(Buffer.alloc(WEBP_HEADER_BYTES))).toBeNull();
  });

  it("refuses a truncated or tampered header", async () => {
    const lossy = await square(640, 480).webp().toBuffer();
    expect(readWebpDimensions(lossy.subarray(0, 20))).toBeNull();

    // RIFF and WEBP in place, a known chunk, but the VP8 start code replaced.
    const broken = Buffer.from(lossy.subarray(0, WEBP_HEADER_BYTES));
    broken[23] = 0x00;
    expect(readWebpDimensions(broken)).toBeNull();

    const notWebp = Buffer.from(lossy.subarray(0, WEBP_HEADER_BYTES));
    notWebp.write("AVIF", 8, "latin1");
    expect(readWebpDimensions(notWebp)).toBeNull();
  });
});
