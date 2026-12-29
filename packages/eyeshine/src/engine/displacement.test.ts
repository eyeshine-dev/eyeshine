import { describe, expect, it } from "vitest";
import { findDisplacement } from "./displacement";
import type { Rect, RgbaImage } from "./types";

function white(width: number, height: number): RgbaImage {
  return { width, height, data: new Uint8Array(width * height * 4).fill(255) };
}

function setPixel(img: RgbaImage, x: number, y: number, rgba: [number, number, number, number]): void {
  const i = (y * img.width + x) * 4;
  img.data.set(rgba, i);
}

/** Deterministic textured pattern: every pixel colour is pseudo-random, so the pattern matches only at its own position. */
function patternColor(px: number, py: number): [number, number, number, number] {
  let h = (px * 73856093) ^ (py * 19349663);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h ^= h >>> 15;
  return [h & 0xff, (h >>> 8) & 0xff, (h >>> 16) & 0xff, 255];
}

function drawPattern(
  img: RgbaImage,
  at: { x: number; y: number },
  size: { width: number; height: number },
): void {
  for (let py = 0; py < size.height; py++) {
    for (let px = 0; px < size.width; px++) setPixel(img, at.x + px, at.y + py, patternColor(px, py));
  }
}

function scene(
  width: number,
  height: number,
  at: { x: number; y: number },
  size: { width: number; height: number },
): RgbaImage {
  const img = white(width, height);
  drawPattern(img, at, size);
  return img;
}

const SIZE = { width: 20, height: 10 };
const RECT: Rect = { x: 40, y: 30, ...SIZE };

describe("findDisplacement", () => {
  it("returns (0,0) for identical images", () => {
    const img = scene(100, 80, RECT, SIZE);
    expect(findDisplacement(img, scene(100, 80, RECT, SIZE), RECT, { maxShift: 10 })).toEqual({
      found: true,
      shift: { dx: 0, dy: 0 },
      diffPixels: 0,
      comparedPixels: 200,
      diffRatio: 0,
    });
  });

  it("finds content that moved", () => {
    const baseline = scene(100, 80, RECT, SIZE);
    const actual = scene(100, 80, { x: 47, y: 27 }, SIZE);
    const result = findDisplacement(baseline, actual, RECT, { maxShift: 10 });
    expect(result).toEqual({
      found: true,
      shift: { dx: 7, dy: -3 },
      diffPixels: 0,
      comparedPixels: 200,
      diffRatio: 0,
    });
  });

  it("does not find content moved beyond maxShift", () => {
    const baseline = scene(100, 80, RECT, SIZE);
    const actual = scene(100, 80, { x: 47, y: 27 }, SIZE);
    const result = findDisplacement(baseline, actual, RECT, { maxShift: 5 });
    expect(result.found).toBe(false);
    expect(result.diffRatio).toBeGreaterThan(0);
    expect(Math.abs(result.shift.dx)).toBeLessThanOrEqual(5);
    expect(Math.abs(result.shift.dy)).toBeLessThanOrEqual(5);
  });

  it("only evaluates (0,0) when maxShift is 0", () => {
    const baseline = scene(100, 80, RECT, SIZE);
    const actual = scene(100, 80, { x: 41, y: 30 }, SIZE);
    const result = findDisplacement(baseline, actual, RECT, { maxShift: 0 });
    expect(result.shift).toEqual({ dx: 0, dy: 0 });
    expect(result.found).toBe(false);
  });

  it("applies maxDiffRatio after re-alignment", () => {
    const baseline = scene(100, 80, RECT, SIZE);
    const actual = scene(100, 80, { x: 44, y: 34 }, SIZE);
    for (const [px, py] of [
      [1, 1],
      [5, 5],
      [10, 8],
    ] as const) {
      const [r, g, b] = patternColor(px, py);
      setPixel(actual, 44 + px, 34 + py, [r < 128 ? 255 : 0, g < 128 ? 255 : 0, b < 128 ? 255 : 0, 255]);
    }
    const loose = findDisplacement(baseline, actual, RECT, { maxShift: 10, maxDiffRatio: 0.02 });
    expect(loose).toEqual({
      found: true,
      shift: { dx: 4, dy: 4 },
      diffPixels: 3,
      comparedPixels: 200,
      diffRatio: 0.015,
    });
    const strict = findDisplacement(baseline, actual, RECT, { maxShift: 10, maxDiffRatio: 0.01 });
    expect(strict.found).toBe(false);
    expect(strict.shift).toEqual({ dx: 4, dy: 4 });
    expect(strict.diffPixels).toBe(3);
  });

  it("uses pixelThreshold per channel", () => {
    const baseline = scene(100, 80, RECT, SIZE);
    const actual = scene(100, 80, RECT, SIZE);
    for (let py = 0; py < SIZE.height; py++) {
      for (let px = 0; px < SIZE.width; px++) {
        const [r, g, b] = patternColor(px, py);
        const bump = (v: number) => (v > 200 ? v - 10 : v + 10);
        setPixel(actual, RECT.x + px, RECT.y + py, [bump(r), bump(g), bump(b), 255]);
      }
    }
    expect(findDisplacement(baseline, actual, RECT, { maxShift: 3, pixelThreshold: 0.1 }).diffPixels).toBe(0);
    const strict = findDisplacement(baseline, actual, RECT, { maxShift: 0, pixelThreshold: 0.02 });
    expect(strict.diffPixels).toBe(200);
    expect(strict.found).toBe(false);
  });

  it("breaks ties by distance, then |dy|, then |dx|, then dy, then dx", () => {
    const baseline = white(30, 30);
    const actual = white(30, 30);
    setPixel(actual, 10, 10, [0, 0, 0, 255]);
    const result = findDisplacement(baseline, actual, { x: 10, y: 10, width: 1, height: 1 }, { maxShift: 3 });
    expect(result).toEqual({
      found: true,
      shift: { dx: -1, dy: 0 },
      diffPixels: 0,
      comparedPixels: 1,
      diffRatio: 0,
    });
  });

  it("skips offsets that leave the image", () => {
    const corner: Rect = { x: 0, y: 0, ...SIZE };
    const baseline = scene(60, 40, corner, SIZE);
    expect(findDisplacement(baseline, scene(60, 40, corner, SIZE), corner, { maxShift: 5 }).shift).toEqual({
      dx: 0,
      dy: 0,
    });
    const moved = scene(60, 40, { x: 2, y: 2 }, SIZE);
    expect(findDisplacement(baseline, moved, corner, { maxShift: 5 })).toMatchObject({
      found: true,
      shift: { dx: 2, dy: 2 },
    });
    const edge: Rect = { x: 40, y: 30, ...SIZE };
    const atEdge = scene(60, 40, edge, SIZE);
    expect(findDisplacement(atEdge, atEdge, edge, { maxShift: 5 }).shift).toEqual({ dx: 0, dy: 0 });
  });

  it("validates its input", () => {
    const img = white(50, 50);
    expect(() =>
      findDisplacement(img, white(50, 51), { x: 0, y: 0, width: 5, height: 5 }, { maxShift: 1 }),
    ).toThrow(RangeError);
    expect(() => findDisplacement(img, img, { x: 48, y: 0, width: 5, height: 5 }, { maxShift: 1 })).toThrow(
      RangeError,
    );
    expect(() => findDisplacement(img, img, { x: 0, y: 0, width: 0, height: 5 }, { maxShift: 1 })).toThrow(
      RangeError,
    );
    expect(() => findDisplacement(img, img, { x: 0, y: 0, width: 5, height: 5 }, { maxShift: -1 })).toThrow(
      RangeError,
    );
    expect(() => findDisplacement(img, img, { x: 0, y: 0, width: 5, height: 5 }, { maxShift: 1.5 })).toThrow(
      RangeError,
    );
  });

  it("is fast enough for a large region", () => {
    const size = { width: 200, height: 150 };
    const rect: Rect = { x: 300, y: 200, ...size };
    const baseline = scene(800, 600, rect, size);
    const actual = scene(800, 600, { x: 312, y: 193 }, size);
    const start = performance.now();
    const result = findDisplacement(baseline, actual, rect, { maxShift: 40 });
    const elapsed = performance.now() - start;
    expect(result).toMatchObject({ found: true, shift: { dx: 12, dy: -7 }, diffPixels: 0 });
    expect(elapsed).toBeLessThan(2000);
  });
});

describe("core", () => {
  const core = RECT;
  const rect: Rect = { x: RECT.x - 6, y: RECT.y - 6, width: RECT.width + 12, height: RECT.height + 12 };

  it("lets what surrounds the core be cut off by the edge of the image", () => {
    // The content was in the corner: at that offset only a part of the rect is inside the image.
    const now = scene(100, 80, RECT, SIZE);
    const before = scene(100, 80, { x: 80, y: 70 }, SIZE);
    expect(findDisplacement(now, before, rect, { maxShift: 45 }).found).toBe(false);
    expect(findDisplacement(now, before, rect, { maxShift: 45, core })).toMatchObject({
      found: true,
      shift: { dx: 40, dy: 40 },
      diffPixels: 0,
      comparedPixels: 26 * 16,
    });
  });

  it("never lets the core itself leave the image", () => {
    const now = scene(100, 80, RECT, SIZE);
    expect(findDisplacement(now, white(100, 80), rect, { maxShift: 45, core }).found).toBe(false);
  });

  it("rejects a core outside the rect", () => {
    const img = white(100, 80);
    expect(() => findDisplacement(img, img, RECT, { maxShift: 1, core: rect })).toThrow(RangeError);
  });
});
