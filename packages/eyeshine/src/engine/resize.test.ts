import { describe, expect, it } from "vitest";
import { createImage } from "./image";
import { fitWithin } from "./resize";
import type { RgbaImage } from "./types";

function fromPixels(width: number, height: number, pixels: number[][]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  pixels.forEach((p, i) => {
    data.set(p, i * 4);
  });
  return { width, height, data };
}

const px = (img: RgbaImage, x: number, y: number) =>
  Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

describe("fitWithin", () => {
  it("returns the same image when it already fits", () => {
    const img = createImage(10, 4);
    expect(fitWithin(img, 10)).toBe(img);
    expect(fitWithin(img, 500)).toBe(img);
  });

  it("averages 2x2 blocks", () => {
    // row 0: A B C C, row 1: D E C C
    const C = [10, 20, 30, 255];
    const img = fromPixels(4, 2, [
      [0, 0, 0, 255],
      [100, 0, 0, 255],
      C,
      C,
      [0, 200, 0, 255],
      [0, 0, 50, 255],
      C,
      C,
    ]);
    const out = fitWithin(img, 2);
    expect([out.width, out.height]).toEqual([2, 1]);
    expect(px(out, 0, 0)).toEqual([25, 50, 13, 255]);
    expect(px(out, 1, 0)).toEqual(C);
  });

  it("handles non-integer ratios with uneven blocks", () => {
    const img = fromPixels(3, 1, [
      [0, 0, 0, 255],
      [10, 10, 10, 255],
      [21, 21, 21, 0],
    ]);
    const out = fitWithin(img, 2);
    expect([out.width, out.height]).toEqual([2, 1]);
    expect(px(out, 0, 0)).toEqual([0, 0, 0, 255]);
    expect(px(out, 1, 0)).toEqual([16, 16, 16, 128]);
  });

  it("keeps at least one pixel on the short side", () => {
    const out = fitWithin(createImage(1, 1000, [9, 9, 9, 255]), 100);
    expect([out.width, out.height]).toEqual([1, 100]);
    expect(px(out, 0, 99)).toEqual([9, 9, 9, 255]);
  });

  it("downscales large images quickly and leaves the input untouched", () => {
    const img = createImage(3000, 2000, [1, 2, 3, 255]);
    const copy = Uint8Array.from(img.data);
    const started = performance.now();
    const out = fitWithin(img, 1024);
    expect(performance.now() - started).toBeLessThan(1500);
    expect([out.width, out.height]).toEqual([1024, 683]);
    expect(px(out, 1023, 682)).toEqual([1, 2, 3, 255]);
    expect(Buffer.from(img.data).equals(Buffer.from(copy))).toBe(true);
  });

  it("rejects invalid sizes", () => {
    const img = createImage(4, 4);
    expect(() => fitWithin(img, 0)).toThrow(RangeError);
    expect(() => fitWithin(img, -2)).toThrow(RangeError);
    expect(() => fitWithin(img, 1.5)).toThrow(RangeError);
  });
});
