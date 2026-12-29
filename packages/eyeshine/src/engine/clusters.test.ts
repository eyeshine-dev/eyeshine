import { describe, expect, it } from "vitest";
import { findClusters } from "./clusters";
import type { DiffMask } from "./types";

function mask(width: number, height: number, points: Array<[number, number, number?]>): DiffMask {
  const data = new Uint8Array(width * height);
  for (const [x, y, cls = 1] of points) data[y * width + x] = cls;
  return { width, height, data };
}

describe("findClusters", () => {
  it("returns nothing for an empty mask", () => {
    expect(findClusters(mask(10, 10, []))).toEqual([]);
  });

  it("finds a single pixel", () => {
    expect(findClusters(mask(10, 10, [[3, 4]]))).toEqual([
      { rect: { x: 3, y: 4, width: 1, height: 1 }, pixelCount: 1 },
    ]);
  });

  it("uses 8-connectivity when mergeDistance is 0", () => {
    expect(
      findClusters(
        mask(5, 5, [
          [0, 0],
          [1, 1],
        ]),
        { mergeDistance: 0 },
      ),
    ).toEqual([{ rect: { x: 0, y: 0, width: 2, height: 2 }, pixelCount: 2 }]);
    expect(
      findClusters(
        mask(5, 5, [
          [0, 0],
          [2, 0],
        ]),
        { mergeDistance: 0 },
      ),
    ).toHaveLength(2);
  });

  it("links pixels whose Chebyshev distance is <= mergeDistance + 1 (odd distance)", () => {
    const linked = findClusters(
      mask(10, 3, [
        [0, 0],
        [2, 0],
      ]),
      { mergeDistance: 1 },
    );
    expect(linked).toEqual([{ rect: { x: 0, y: 0, width: 3, height: 1 }, pixelCount: 2 }]);
    const apart = findClusters(
      mask(10, 3, [
        [0, 0],
        [3, 0],
      ]),
      { mergeDistance: 1 },
    );
    expect(apart).toHaveLength(2);
  });

  it("links pixels whose Chebyshev distance is <= mergeDistance + 1 (even distance)", () => {
    expect(
      findClusters(
        mask(10, 10, [
          [0, 0],
          [3, 3],
        ]),
        { mergeDistance: 2 },
      ),
    ).toHaveLength(1);
    expect(
      findClusters(
        mask(10, 10, [
          [0, 0],
          [4, 0],
        ]),
        { mergeDistance: 2 },
      ),
    ).toHaveLength(2);
  });

  it("defaults mergeDistance to 8", () => {
    expect(
      findClusters(
        mask(20, 20, [
          [0, 0],
          [9, 9],
        ]),
      ),
    ).toHaveLength(1);
    expect(
      findClusters(
        mask(20, 20, [
          [0, 0],
          [10, 0],
        ]),
      ),
    ).toHaveLength(2);
  });

  it("links chains transitively", () => {
    expect(
      findClusters(
        mask(20, 2, [
          [0, 0],
          [5, 0],
          [10, 0],
        ]),
        { mergeDistance: 4 },
      ),
    ).toEqual([{ rect: { x: 0, y: 0, width: 11, height: 1 }, pixelCount: 3 }]);
  });

  it("uses the bounding box of the changed pixels only", () => {
    expect(
      findClusters(
        mask(20, 20, [
          [2, 2],
          [6, 2],
        ]),
      ),
    ).toEqual([{ rect: { x: 2, y: 2, width: 5, height: 1 }, pixelCount: 2 }]);
  });

  it("handles pixels on the image borders", () => {
    expect(
      findClusters(
        mask(10, 10, [
          [0, 0],
          [9, 9],
        ]),
        { mergeDistance: 20 },
      ),
    ).toEqual([{ rect: { x: 0, y: 0, width: 10, height: 10 }, pixelCount: 2 }]);
  });

  it("only counts the requested pixel classes", () => {
    const m = mask(10, 10, [
      [1, 1, 1],
      [5, 5, 2],
      [8, 8, 3],
    ]);
    expect(findClusters(m, { mergeDistance: 0 })).toEqual([
      { rect: { x: 1, y: 1, width: 1, height: 1 }, pixelCount: 1 },
    ]);
    expect(findClusters(m, { mergeDistance: 0, classes: [1, 2] })).toHaveLength(2);
    expect(findClusters(m, { mergeDistance: 0, classes: [3] })).toEqual([
      { rect: { x: 8, y: 8, width: 1, height: 1 }, pixelCount: 1 },
    ]);
  });

  it("drops clusters smaller than minPixels", () => {
    const m = mask(30, 30, [
      [0, 0],
      [20, 20],
      [21, 20],
    ]);
    expect(findClusters(m, { mergeDistance: 0, minPixels: 2 })).toEqual([
      { rect: { x: 20, y: 20, width: 2, height: 1 }, pixelCount: 2 },
    ]);
  });

  it("sorts by size, then y, then x, and limits the count", () => {
    const m = mask(40, 40, [
      [8, 1],
      [5, 1],
      [2, 7],
      [30, 30],
      [31, 30],
      [32, 30],
    ]);
    const all = findClusters(m, { mergeDistance: 0 });
    expect(all.map((c) => [c.rect.x, c.rect.y, c.pixelCount])).toEqual([
      [30, 30, 3],
      [5, 1, 1],
      [8, 1, 1],
      [2, 7, 1],
    ]);
    expect(findClusters(m, { mergeDistance: 0, maxClusters: 2 }).map((c) => [c.rect.x, c.rect.y])).toEqual([
      [30, 30],
      [5, 1],
    ]);
  });

  it("validates its input", () => {
    expect(() => findClusters({ width: 3, height: 3, data: new Uint8Array(8) })).toThrow(RangeError);
    expect(() => findClusters(mask(3, 3, []), { mergeDistance: -1 })).toThrow(RangeError);
  });

  it("is fast on a full-HD sparse mask", () => {
    const width = 1920;
    const height = 1080;
    const data = new Uint8Array(width * height);
    let seed = 12345;
    for (let i = 0; i < 20_000; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      data[seed % data.length] = 1;
    }
    const start = performance.now();
    const clusters = findClusters({ width, height, data }, { mergeDistance: 8, maxClusters: 1000 });
    const elapsed = performance.now() - start;
    expect(clusters.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1500);
  });

  it("is fast on a dense mask", () => {
    const width = 1000;
    const height = 1000;
    const data = new Uint8Array(width * height).fill(1);
    const start = performance.now();
    const clusters = findClusters({ width, height, data });
    const elapsed = performance.now() - start;
    expect(clusters).toEqual([{ rect: { x: 0, y: 0, width: 1000, height: 1000 }, pixelCount: 1_000_000 }]);
    expect(elapsed).toBeLessThan(1500);
  });
});
