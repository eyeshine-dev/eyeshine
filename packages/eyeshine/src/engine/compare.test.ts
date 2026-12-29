import { describe, expect, it } from "vitest";
import { compare } from "./compare";
import type { CompareOptions, EngineRegion, RgbaImage } from "./types";

const OPTS: CompareOptions = { threshold: 0.1, includeAA: false, maxDiffRatio: 0, clusterMergeDistance: 8 };

function white(width = 100, height = 80): RgbaImage {
  return { width, height, data: new Uint8Array(width * height * 4).fill(255) };
}

function dot(
  img: RgbaImage,
  x: number,
  y: number,
  rgba: [number, number, number, number] = [0, 0, 0, 255],
): RgbaImage {
  img.data.set(rgba, (y * img.width + x) * 4);
  return img;
}

function block(img: RgbaImage, x0: number, y0: number, w: number, h: number): RgbaImage {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = (x * 37 + y * 91) % 200;
      dot(img, x0 + x, y0 + y, [v, 255 - v, (v * 7) % 256, 255]);
    }
  }
  return img;
}

describe("compare", () => {
  it("reports identical images", () => {
    const result = compare(white(), white(), [], OPTS);
    expect(result).toMatchObject({
      status: "identical",
      diffPixels: 0,
      aaPixels: 0,
      diffRatio: 0,
      clusters: [],
    });
    expect(result.totalPixels).toBe(8000);
    expect(result.mask?.data.length).toBe(8000);
  });

  it("fails on a single changed pixel with the default strictness", () => {
    const result = compare(white(), dot(white(), 10, 10), [], OPTS);
    expect(result.status).toBe("different");
    expect(result.diffPixels).toBe(1);
    expect(result.clusters).toEqual([{ rect: { x: 10, y: 10, width: 1, height: 1 }, pixelCount: 1 }]);
  });

  it("accepts differences under maxDiffRatio", () => {
    const result = compare(white(), dot(white(), 10, 10), [], { ...OPTS, maxDiffRatio: 0.001 });
    expect(result.status).toBe("equivalent");
  });

  it("ignores regions", () => {
    const regions: EngineRegion[] = [
      { index: 0, kind: "ignore", rect: { x: 5, y: 5, width: 10, height: 10 } },
    ];
    const result = compare(white(), dot(white(), 10, 10), regions, OPTS);
    expect(result.status).toBe("equivalent");
    expect(result.diffPixels).toBe(0);
    expect(result.clusters).toEqual([]);
    expect(result.regions[0]).toMatchObject({
      index: 0,
      kind: "ignore",
      passed: true,
      diffPixels: 1,
      totalPixels: 100,
    });
  });

  it("applies region tolerances", () => {
    const actual = dot(dot(dot(white(), 20, 20), 21, 20), 22, 20);
    const rect = { x: 20, y: 20, width: 10, height: 10 };
    const loose = compare(white(), actual, [{ index: 0, kind: "tolerance", rect, maxDiffRatio: 0.05 }], OPTS);
    expect(loose.status).toBe("equivalent");
    expect(loose.regions[0]).toMatchObject({ passed: true, diffPixels: 3, diffRatio: 0.03 });
    const strict = compare(
      white(),
      actual,
      [{ index: 0, kind: "tolerance", rect, maxDiffRatio: 0.01 }],
      OPTS,
    );
    expect(strict.status).toBe("different");
    expect(strict.regions[0]?.passed).toBe(false);
    expect(strict.diffPixels).toBe(3);
  });

  it("accepts displaced content within maxShift", () => {
    const baseline = block(white(), 30, 30, 12, 8);
    const actual = block(white(), 35, 33, 12, 8);
    const region: EngineRegion = {
      index: 0,
      kind: "displacement",
      rect: { x: 30, y: 30, width: 12, height: 8 },
      maxShift: 10,
    };
    const ok = compare(baseline, actual, [region], OPTS);
    expect(ok.status).toBe("equivalent");
    expect(ok.regions[0]).toMatchObject({ passed: true, shift: { dx: 5, dy: 3 }, diffPixels: 0 });
    expect(ok.diffPixels).toBe(0);

    const tooFar = compare(baseline, actual, [{ ...region, maxShift: 2 }], OPTS);
    expect(tooFar.status).toBe("different");
    expect(tooFar.regions[0]?.passed).toBe(false);
  });

  it("flags AI regions with differences", () => {
    const regions: EngineRegion[] = [{ index: 0, kind: "ai", rect: { x: 0, y: 0, width: 20, height: 20 } }];
    const changed = compare(white(), dot(white(), 3, 3), regions, OPTS);
    expect(changed.status).toBe("needs-ai");
    expect(changed.regions[0]).toMatchObject({ passed: false, needsAi: true, diffPixels: 1 });
    expect(changed.diffPixels).toBe(0);

    const unchanged = compare(white(), white(), regions, OPTS);
    expect(unchanged.status).toBe("identical");
    expect(unchanged.regions[0]).toMatchObject({ passed: true, needsAi: false });
  });

  it("lets deterministic failures win over AI regions", () => {
    const regions: EngineRegion[] = [{ index: 0, kind: "ai", rect: { x: 0, y: 0, width: 20, height: 20 } }];
    const result = compare(white(), dot(dot(white(), 3, 3), 60, 60), regions, OPTS);
    expect(result.status).toBe("different");
    expect(result.clusters).toEqual([{ rect: { x: 60, y: 60, width: 1, height: 1 }, pixelCount: 1 }]);
  });

  it("does not count pixels twice when regions overlap", () => {
    const regions: EngineRegion[] = [
      { index: 0, kind: "ignore", rect: { x: 0, y: 0, width: 10, height: 10 } },
      { index: 1, kind: "tolerance", rect: { x: 0, y: 0, width: 20, height: 20 }, maxDiffRatio: 0 },
    ];
    const result = compare(white(), dot(white(), 5, 5), regions, OPTS);
    expect(result.status).toBe("equivalent");
    expect(result.regions[1]).toMatchObject({ diffPixels: 0, passed: true });
  });

  it("handles regions outside the image", () => {
    const regions: EngineRegion[] = [
      { index: 0, kind: "ignore", rect: { x: 500, y: 500, width: 10, height: 10 } },
    ];
    const result = compare(white(), white(), regions, OPTS);
    expect(result.regions[0]).toMatchObject({ passed: true, totalPixels: 0 });
  });

  it("reports size mismatches", () => {
    expect(compare(white(10, 10), white(10, 12), [], OPTS)).toMatchObject({
      status: "size-mismatch",
      width: 10,
      height: 12,
      diffRatio: 1,
      mask: null,
    });
  });

  it("never modifies its inputs", () => {
    const baseline = block(white(), 30, 30, 12, 8);
    const actual = block(white(), 35, 33, 12, 8);
    const before = [Uint8Array.from(baseline.data), Uint8Array.from(actual.data)];
    compare(
      baseline,
      actual,
      [{ index: 0, kind: "displacement", rect: { x: 30, y: 30, width: 12, height: 8 }, maxShift: 10 }],
      OPTS,
    );
    expect(baseline.data).toEqual(before[0]);
    expect(actual.data).toEqual(before[1]);
  });
});

describe("displacement regions", () => {
  const SIZE = { width: 12, height: 8 };
  const scene = (x: number, y: number) => block(white(), x, y, SIZE.width, SIZE.height);
  const region = (x: number, y: number, extra: Partial<EngineRegion> = {}): EngineRegion => ({
    index: 0,
    kind: "displacement",
    rect: { x, y, ...SIZE },
    maxShift: 10,
    ...extra,
  });

  it("covers the place that the element left when the rect is measured on the actual image", () => {
    // A selector gives the place where the element is now, in any direction and up to the exact maximum.
    for (const [dx, dy] of [
      [0, 6],
      [0, -6],
      [10, 0],
      [-10, 0],
      [-10, 10],
      [3, -7],
    ] as const) {
      const result = compare(
        scene(40, 30),
        scene(40 + dx, 30 + dy),
        [region(40 + dx, 30 + dy, { measured: true })],
        OPTS,
      );
      expect(result.status).toBe("equivalent");
      expect(result.diffPixels).toBe(0);
      expect(result.regions[0]).toMatchObject({ passed: true, shift: { dx, dy }, diffPixels: 0 });
    }
  });

  it("finds elements that moved away from the edge of the capture, and towards it", () => {
    const edge = { x: 100 - SIZE.width, y: 80 - SIZE.height };
    const away = compare(
      scene(edge.x, edge.y),
      scene(edge.x - 5, edge.y - 5),
      [region(edge.x - 5, edge.y - 5, { measured: true })],
      OPTS,
    );
    expect(away.status).toBe("equivalent");
    const towards = compare(
      scene(edge.x - 5, edge.y - 5),
      scene(edge.x, edge.y),
      [region(edge.x, edge.y, { measured: true })],
      OPTS,
    );
    expect(towards.status).toBe("equivalent");
  });

  it("fails when the element moved too far or changed", () => {
    const far = compare(scene(40, 30), scene(51, 30), [region(51, 30, { measured: true })], OPTS);
    expect(far.status).toBe("different");
    expect(far.regions[0]?.passed).toBe(false);
    const changed = dot(scene(44, 30), 46, 33, [255, 0, 255, 255]);
    expect(compare(scene(40, 30), changed, [region(44, 30, { measured: true })], OPTS).status).toBe(
      "different",
    );
    const tolerated = region(44, 30, { measured: true, maxDiffRatio: 0.02 });
    expect(compare(scene(40, 30), changed, [tolerated], OPTS).status).toBe("equivalent");
  });

  it("still sees changes next to the element", () => {
    const actual = dot(scene(40, 36), 38, 38);
    const result = compare(scene(40, 30), actual, [region(40, 36, { measured: true })], OPTS);
    expect(result.status).toBe("different");
    expect(result.clusters).toEqual([{ rect: { x: 38, y: 38, width: 1, height: 1 }, pixelCount: 1 }]);
  });

  it("accepts a rect given by a person on the old place or on the new one", () => {
    for (const rect of [region(40, 30), region(43, 36)]) {
      const result = compare(scene(40, 30), scene(43, 36), [rect], OPTS);
      expect(result.status).toBe("equivalent");
      expect(result.regions[0]?.shift).toEqual({ dx: 3, dy: 6 });
    }
  });
});
