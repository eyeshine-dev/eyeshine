import pixelmatch from "pixelmatch";
import { describe, expect, it } from "vitest";
import { classifyPixels } from "./pixel-diff";
import type { RgbaImage } from "./types";

function white(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8Array(width * height * 4).fill(255) };
}

function set(img: RgbaImage, x: number, y: number, rgba: [number, number, number, number]): void {
  img.data.set(rgba, (y * img.width + x) * 4);
}

/** Soft-edged disc (anti-aliased border) centred at (cx, cy). */
function disc(width: number, height: number, cx: number, cy: number, r: number): RgbaImage {
  const img = white(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const coverage = Math.max(0, Math.min(1, r - d + 0.5));
      const v = Math.round(255 - coverage * 255);
      set(img, x, y, [v, v, v, 255]);
    }
  }
  return img;
}

const count = (data: Uint8Array, value: number) => data.reduce((n, v) => (v === value ? n + 1 : n), 0);

describe("classifyPixels", () => {
  it("returns an all-zero mask for identical images", () => {
    const result = classifyPixels(white(8, 6), white(8, 6), { threshold: 0.1, includeAA: false });
    expect(result.mask.width).toBe(8);
    expect(result.mask.height).toBe(6);
    expect(result.mask.data).toBeInstanceOf(Uint8Array);
    expect(result.mask.data.length).toBe(48);
    expect(count(result.mask.data, 0)).toBe(48);
    expect(result.diffPixels).toBe(0);
    expect(result.aaPixels).toBe(0);
  });

  it("marks a clearly different pixel as DIFF", () => {
    const actual = white(9, 9);
    set(actual, 4, 3, [0, 0, 0, 255]);
    const result = classifyPixels(white(9, 9), actual, { threshold: 0.1, includeAA: false });
    expect(result.diffPixels).toBe(1);
    expect(result.mask.data[3 * 9 + 4]).toBe(1);
    expect(count(result.mask.data, 1)).toBe(1);
  });

  it("respects the threshold", () => {
    const actual = white(9, 9);
    set(actual, 4, 4, [250, 250, 250, 255]);
    expect(classifyPixels(white(9, 9), actual, { threshold: 0.1, includeAA: false }).diffPixels).toBe(0);
    expect(classifyPixels(white(9, 9), actual, { threshold: 0, includeAA: false }).diffPixels).toBe(1);
  });

  it("matches pixelmatch counts, with and without anti-aliasing", () => {
    const a = disc(80, 60, 40, 30, 20);
    const b = disc(80, 60, 41.4, 30.6, 20);
    const pmStrict = pixelmatch(a.data, b.data, null, 80, 60, { threshold: 0.1, includeAA: false });
    const pmAA = pixelmatch(a.data, b.data, null, 80, 60, { threshold: 0.1, includeAA: true });

    const excluded = classifyPixels(a, b, { threshold: 0.1, includeAA: false });
    expect(excluded.diffPixels).toBe(pmStrict);
    expect(excluded.aaPixels).toBe(pmAA - pmStrict);
    expect(count(excluded.mask.data, 1)).toBe(excluded.diffPixels);
    expect(count(excluded.mask.data, 2)).toBe(excluded.aaPixels);

    const included = classifyPixels(a, b, { threshold: 0.1, includeAA: true });
    expect(included.diffPixels).toBe(pmAA);
    expect(included.aaPixels).toBe(0);
    expect(count(included.mask.data, 2)).toBe(0);
  });

  it("works with views that are not 4-byte aligned", () => {
    const backing = new Uint8Array(4 * 4 * 4 + 1).fill(255);
    const unaligned: RgbaImage = { width: 4, height: 4, data: backing.subarray(1) };
    const actual = white(4, 4);
    set(actual, 1, 1, [0, 0, 0, 255]);
    expect(classifyPixels(unaligned, actual, { threshold: 0.1, includeAA: false }).diffPixels).toBe(1);
  });

  it("does not modify its inputs", () => {
    const a = disc(30, 30, 15, 15, 8);
    const b = disc(30, 30, 16, 15, 8);
    const aCopy = Uint8Array.from(a.data);
    const bCopy = Uint8Array.from(b.data);
    classifyPixels(a, b, { threshold: 0.1, includeAA: false });
    expect(a.data).toEqual(aCopy);
    expect(b.data).toEqual(bCopy);
  });

  it("rejects images of different sizes", () => {
    expect(() => classifyPixels(white(4, 4), white(4, 5), { threshold: 0.1, includeAA: false })).toThrow(
      RangeError,
    );
  });

  it("is fast on full-HD images", () => {
    const a = white(1920, 1080);
    const b = white(1920, 1080);
    for (let i = 0; i < 50_000; i++) b.data[(i * 9973) % b.data.length] = 0;
    const start = performance.now();
    classifyPixels(a, b, { threshold: 0.1, includeAA: false });
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
