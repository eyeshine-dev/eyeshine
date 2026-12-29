import { engine } from "eyeshine";
import { describe, expect, it } from "vitest";
import {
  lcg,
  mutate,
  OPTIONS,
  renderBenchMarkdown,
  SCENARIOS,
  SIZES,
  stats,
  syntheticPage,
} from "./bench.mjs";

const darkPixels = (image) => {
  let n = 0;
  for (let i = 0; i < image.data.length; i += 4) if (image.data[i] === 34) n++;
  return n;
};

describe("lcg", () => {
  it("is deterministic and stays in [0, 1)", () => {
    const a = lcg(7);
    const b = lcg(7);
    const values = Array.from({ length: 1000 }, () => a());
    expect(values).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(lcg(1)()).toBe(((Math.imul(1, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    expect(lcg(8)()).not.toBe(lcg(7)());
  });
});

describe("syntheticPage", () => {
  it("draws deterministic text lines", () => {
    const page = syntheticPage(320, 96, 3);
    expect(page.width).toBe(320);
    expect(page.height).toBe(96);
    expect(page.data).toEqual(syntheticPage(320, 96, 3).data);
    expect(page.data).not.toEqual(syntheticPage(320, 96, 4).data);
    const share = darkPixels(page) / (320 * 96);
    expect(share).toBeGreaterThan(0.2);
    expect(share).toBeLessThan(0.6);
    // Rows 14..23 of every line are blank, and the 16 px margins too.
    for (let y = 14; y < 24; y++)
      for (let x = 0; x < 320; x++) expect(page.data[(y * 320 + x) * 4]).toBe(255);
    for (let y = 0; y < 96; y++) {
      expect(page.data[(y * 320 + 15) * 4]).toBe(255);
      expect(page.data[(y * 320 + 304) * 4]).toBe(255);
    }
    // Every row of a line has the same words.
    const row = (y) => page.data.slice(y * 320 * 4, (y + 1) * 320 * 4);
    expect(row(13)).toEqual(row(0));
    expect(row(24)).not.toEqual(row(0));
  });
});

describe("mutate", () => {
  const base = syntheticPage(400, 200, 1);
  const diff = (scenario) => engine.compare(base, mutate(base, scenario, 2), [], OPTIONS).diffPixels;

  it("produces the expected amount of change", () => {
    expect(diff("identical")).toBe(0);
    expect(diff("noise")).toBe(0);
    expect(diff("small-change")).toBeGreaterThan(1000);
    expect(diff("small-change")).toBeLessThanOrEqual(120 * 20);
    expect(diff("large-change")).toBeGreaterThan(400 * 100 * 0.9);
  });

  it("never changes its input and keeps alpha", () => {
    const copy = new Uint8Array(base.data);
    for (const s of SCENARIOS) {
      const out = mutate(base, s, 2);
      expect(out.width).toBe(400);
      expect(out.data).not.toBe(base.data);
      for (let i = 3; i < out.data.length; i += 4)
        if (out.data[i] !== 255) throw new Error(`alpha changed (${s})`);
    }
    expect(base.data).toEqual(copy);
    const inverted = mutate(base, "small-change", 2);
    expect(inverted.data[(40 * 400 + 40) * 4]).toBe(255 - (base.data[(40 * 400 + 40) * 4] ?? 0));
    expect(inverted.data[(39 * 400 + 40) * 4]).toBe(base.data[(39 * 400 + 40) * 4]);
    expect(() => mutate(base, "blur", 2)).toThrow("Unknown scenario: blur");
  });

  it("clips the small change to tiny images", () => {
    const tiny = syntheticPage(100, 50, 1);
    expect(engine.compare(tiny, mutate(tiny, "small-change", 2), [], OPTIONS).diffPixels).toBeLessThanOrEqual(
      60 * 10,
    );
  });
});

describe("stats", () => {
  it("summarises samples", () => {
    expect(stats([5, 1, 3])).toEqual({ runs: 3, min: 1, median: 3, p95: 5, mean: 3 });
    expect(stats([4, 1, 2, 3])).toEqual({ runs: 4, min: 1, median: 2.5, p95: 4, mean: 2.5 });
    const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(stats(twenty)).toEqual({ runs: 20, min: 1, median: 10.5, p95: 19, mean: 10.5 });
    expect(stats([1.004, 2.006])).toEqual({ runs: 2, min: 1, median: 1.51, p95: 2.01, mean: 1.51 });
    expect(() => stats([])).toThrow("No samples");
  });
});

describe("renderBenchMarkdown", () => {
  it("renders a table with throughput", () => {
    const md = renderBenchMarkdown(
      [
        { name: "compare, identical", width: 1920, height: 1080, median: 12.345, p95: 15 },
        { name: "PNG encode", width: 1280, height: 800, median: 0, p95: 0.04 },
      ],
      { node: "v22.12.0", platform: "linux-x64", cpu: "Test CPU", runs: 15 },
    );
    expect(md).toBe(
      "Node v22.12.0 · linux-x64 · Test CPU · 15 runs per case (median and p95, ms)\n" +
        "\n" +
        "| Case | Size | Megapixels | Median (ms) | p95 (ms) | Megapixels/s |\n" +
        "| --- | --- | ---: | ---: | ---: | ---: |\n" +
        "| compare, identical | 1920×1080 | 2.07 | 12.3 | 15.0 | 168 |\n" +
        "| PNG encode | 1280×800 | 1.02 | 0.0 | 0.0 | — |\n",
    );
  });

  it("measures the planned sizes", () => {
    expect(SIZES).toEqual([
      [1280, 800],
      [1920, 1080],
      [1280, 6000],
      [3840, 2160],
    ]);
    expect(OPTIONS).toEqual({ threshold: 0.1, includeAA: false, maxDiffRatio: 0, clusterMergeDistance: 8 });
  });
});
