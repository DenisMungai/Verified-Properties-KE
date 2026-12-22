/**
 * jSquash expects the browser ImageData constructor. workerd does not provide it, so install the
 * small structural subset the codecs and resizer use before initializing any WASM module.
 */
export function ensureImageData(): void {
  if (typeof globalThis.ImageData !== "undefined") return;
  class WorkerImageData {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;

    constructor(data: Uint8ClampedArray, width: number, height: number) {
      if (data.length !== width * height * 4) throw new RangeError("ImageData dimensions do not match its pixel data");
      this.data = data;
      this.width = width;
      this.height = height;
    }
  }
  Object.defineProperty(globalThis, "ImageData", { value: WorkerImageData, configurable: true });
}
