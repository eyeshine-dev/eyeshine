import { describe, expect, it } from "vitest";
import { compare } from "../engine/compare";
import { createImage, encodePng } from "../engine/image";
import type { EngineRegion, RgbaImage } from "../engine/types";
import { evidenceHashOf } from "./evidence";

const OPTS = { threshold: 0.1, includeAA: false, maxDiffRatio: 0, clusterMergeDistance: 8 };
type Dot = [x: number, y: number, grey: number];

function image(dots: Dot[], width = 60): RgbaImage {
  const img = createImage(width, 40);
  for (const [x, y, v] of dots) img.data.set([v, v, v, 255], (y * width + x) * 4);
  return img;
}
const clock = (width = 20): EngineRegion => ({
  index: 0,
  kind: "ignore",
  rect: { x: 0, y: 0, width, height: 10 },
});

function evidence(actual: RgbaImage, regions: EngineRegion[] = [clock()], baselineHash = "b"): string {
  const comparison = compare(createImage(60, 40), actual, regions, OPTS);
  return evidenceHashOf({ baselineHash, actualPng: encodePng(actual), actual, comparison });
}

describe("evidenceHashOf", () => {
  const title: Dot = [40, 30, 0];

  it("does not change with what an ignored area shows, nor with its size", () => {
    const reference = evidence(image([title]));
    expect(evidence(image([title, [5, 5, 0]]))).toBe(reference);
    expect(evidence(image([title, [7, 2, 80]]), [clock(24)])).toBe(reference);
  });

  it("changes with any other difference: another place, another colour, one more, one less", () => {
    const hashes = [
      image([title]),
      image([[41, 30, 0]]),
      image([[40, 30, 90]]),
      image([title, [50, 35, 0]]),
      image([]),
    ].map((actual) => evidence(actual));
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it("changes when the same pixels stop being ignored", () => {
    const actual = image([title, [5, 5, 0]]);
    expect(evidence(actual, [])).not.toBe(evidence(actual));
  });

  it("does not change with differences that the comparison does not count", () => {
    expect(evidence(image([title, [50, 35, 250]]))).toBe(evidence(image([title])));
  });

  it("changes with the baseline", () => {
    expect(evidence(image([title]), [clock()], "other")).not.toBe(evidence(image([title])));
  });

  it("is the whole capture when the size changes: regions are not applied then", () => {
    expect(evidence(image([title], 61))).not.toBe(evidence(image([title, [5, 5, 0]], 61)));
  });
});
