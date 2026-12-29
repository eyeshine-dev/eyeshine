import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyOutcomes,
  loadRegionsFile,
  resolveRegions,
  saveRegionsFile,
  selectorsOf,
  unmatchedWarnings,
} from "./regions";
import type { RegionRule } from "./schema/regions";

const rectAt = (x: number) => ({ x, y: 0, width: 4, height: 4 });

describe("resolveRegions", () => {
  const base = { dpr: 1, imageWidth: 200, imageHeight: 100, selectorRects: {} };

  it("resolves fixed rects", () => {
    const rules: RegionRule[] = [{ type: "ignore", rect: { x: 10, y: 20, width: 30, height: 5 } }];
    expect(resolveRegions({ ...base, rules })).toEqual({
      engine: [{ index: 0, kind: "ignore", rect: { x: 10, y: 20, width: 30, height: 5 } }],
      results: [
        {
          index: 0,
          type: "ignore",
          rect: { x: 10, y: 20, width: 30, height: 5 },
          diffPixels: 0,
          diffRatio: 0,
          passed: true,
        },
      ],
      rules,
    });
  });

  it("grows targets by their padding before scaling and clips them to the image", () => {
    const rules: RegionRule[] = [
      { type: "displacement", selector: ".fab", maxShift: 8, maxDiffRatio: 0, padding: 4 },
      { type: "ignore", rect: { x: 1, y: 1, width: 2, height: 2 }, padding: 3 },
    ];
    const out = resolveRegions({
      ...base,
      dpr: 2,
      rules,
      selectorRects: { ".fab": [{ x: 50, y: 20, width: 10, height: 5 }] },
    });
    expect(out.engine.map((r) => r.rect)).toEqual([
      { x: 92, y: 32, width: 36, height: 26 },
      { x: 0, y: 0, width: 12, height: 12 },
    ]);
  });

  it("returns the rule of every target, including each selector match", () => {
    const rules: RegionRule[] = [
      { type: "ignore", selector: ".ad" },
      { type: "ai", rect: { x: 0, y: 0, width: 5, height: 5 }, prompt: "time may change" },
    ];
    const out = resolveRegions({ ...base, rules, selectorRects: { ".ad": [rectAt(0), rectAt(10)] } });
    expect(out.rules).toEqual([rules[0], rules[0], rules[1]]);
    expect(out.rules).toHaveLength(out.results.length);
  });

  it("scales by the device pixel ratio and covers partial pixels", () => {
    const rules: RegionRule[] = [{ type: "ignore", rect: { x: 10.5, y: 3.2, width: 20.2, height: 5 } }];
    const out = resolveRegions({ ...base, dpr: 2, rules });
    expect(out.engine[0]?.rect).toEqual({ x: 21, y: 6, width: 41, height: 11 });
  });

  it("expands selectors into one region per match and keeps names", () => {
    const rules: RegionRule[] = [
      { type: "ignore", selector: ".clock", name: "clocks" },
      { type: "tolerance", selector: ".banner", maxDiffRatio: 0.1 },
    ];
    const out = resolveRegions({
      ...base,
      rules,
      selectorRects: {
        ".clock": [
          { x: 0, y: 0, width: 10, height: 10 },
          { x: 50, y: 0, width: 10, height: 10 },
        ],
        ".banner": [{ x: 0, y: 50, width: 200, height: 20 }],
      },
    });
    expect(out.engine).toEqual([
      { index: 0, kind: "ignore", rect: { x: 0, y: 0, width: 10, height: 10 } },
      { index: 1, kind: "ignore", rect: { x: 50, y: 0, width: 10, height: 10 } },
      { index: 2, kind: "tolerance", rect: { x: 0, y: 50, width: 200, height: 20 }, maxDiffRatio: 0.1 },
    ]);
    expect(out.results.map((r) => [r.index, r.name, r.selector])).toEqual([
      [0, "clocks", ".clock"],
      [1, "clocks", ".clock"],
      [2, undefined, ".banner"],
    ]);
  });

  it("reports selectors that matched nothing with a null rect", () => {
    const rules: RegionRule[] = [
      { type: "ai", selector: ".promo", prompt: "any discount" },
      { type: "ignore", rect: { x: 0, y: 0, width: 5, height: 5 } },
    ];
    const out = resolveRegions({ ...base, rules, selectorRects: { ".promo": [] } });
    expect(out.results[0]).toEqual({
      index: 0,
      type: "ai",
      selector: ".promo",
      rect: null,
      diffPixels: 0,
      diffRatio: 0,
      passed: true,
    });
    expect(out.engine).toEqual([{ index: 1, kind: "ignore", rect: { x: 0, y: 0, width: 5, height: 5 } }]);
  });

  it("clips to the image and drops targets outside it", () => {
    const rules: RegionRule[] = [
      { type: "ignore", rect: { x: 190, y: 90, width: 50, height: 50 } },
      { type: "ignore", rect: { x: 300, y: 0, width: 10, height: 10 } },
    ];
    const out = resolveRegions({ ...base, rules });
    expect(out.engine).toEqual([
      { index: 0, kind: "ignore", rect: { x: 190, y: 90, width: 10, height: 10 } },
    ]);
    expect(out.results[1]?.rect).toBeNull();
  });

  it("adds the shadow of the element to displacement regions only, and keeps the element as core", () => {
    const shadow = { top: 2, right: 6, bottom: 10, left: 6 };
    const element = { x: 50, y: 40, width: 20, height: 10 };
    const out = resolveRegions({
      ...base,
      dpr: 2,
      imageWidth: 400,
      imageHeight: 200,
      rules: [
        { type: "displacement", selector: ".fab", maxShift: 8, maxDiffRatio: 0 },
        { type: "ignore", selector: ".fab" },
      ],
      selectorRects: { ".fab": [{ ...element, shadow }] },
    });
    expect(out.engine[0]).toMatchObject({
      rect: { x: 88, y: 76, width: 64, height: 44 },
      core: { x: 100, y: 80, width: 40, height: 20 },
    });
    expect(out.engine[1]?.rect).toEqual({ x: 100, y: 80, width: 40, height: 20 });
  });

  it("tells the engine when a displacement rect was measured on the capture", () => {
    const rule = { type: "displacement", maxShift: 8, maxDiffRatio: 0 } as const;
    const rect = { x: 5, y: 5, width: 10, height: 5 };
    const rules: RegionRule[] = [
      { ...rule, selector: ".fab" },
      { ...rule, rect },
    ];
    const { engine } = resolveRegions({ ...base, rules, selectorRects: { ".fab": [rect] } });
    expect(engine.map((r) => r.measured)).toEqual([true, undefined]);
  });

  it("scales the displacement radius", () => {
    const rules: RegionRule[] = [
      { type: "displacement", rect: { x: 0, y: 0, width: 10, height: 10 }, maxShift: 15, maxDiffRatio: 0.02 },
    ];
    expect(resolveRegions({ ...base, dpr: 2, rules }).engine[0]).toEqual({
      index: 0,
      kind: "displacement",
      rect: { x: 0, y: 0, width: 20, height: 20 },
      maxShift: 30,
      maxDiffRatio: 0.02,
    });
    expect(
      resolveRegions({ ...base, dpr: 0.25, rules: [{ ...rules[0], maxShift: 1 } as RegionRule] }).engine[0]
        ?.maxShift,
    ).toBe(1);
  });
});

describe("applyOutcomes", () => {
  it("copies outcome numbers by index", () => {
    const results = resolveRegions({
      dpr: 1,
      imageWidth: 100,
      imageHeight: 100,
      selectorRects: {},
      rules: [
        { type: "displacement", rect: { x: 0, y: 0, width: 10, height: 10 }, maxShift: 5, maxDiffRatio: 0 },
        { type: "ignore", rect: { x: 20, y: 0, width: 10, height: 10 } },
      ],
    }).results;
    const updated = applyOutcomes(results, [
      {
        index: 0,
        kind: "displacement",
        rect: { x: 0, y: 0, width: 10, height: 10 },
        diffPixels: 2,
        totalPixels: 100,
        diffRatio: 0.02,
        passed: false,
        shift: { dx: 3, dy: -1 },
        needsAi: false,
      },
    ]);
    expect(updated[0]).toMatchObject({
      diffPixels: 2,
      diffRatio: 0.02,
      passed: false,
      shift: { dx: 3, dy: -1 },
    });
    expect(updated[1]).toEqual(results[1]);
    expect(results[0]?.diffPixels).toBe(0);
  });
});

describe("selectorsOf", () => {
  it("lists distinct selectors in order", () => {
    expect(
      selectorsOf([
        { type: "ignore", selector: ".b" },
        { type: "ignore", rect: { x: 0, y: 0, width: 1, height: 1 } },
        { type: "ai", selector: ".a", prompt: "p" },
        { type: "ignore", selector: ".b" },
      ]),
    ).toEqual([".b", ".a"]);
  });
});

describe("regions sidecar files", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "eyeshine-regions-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("returns [] when there is no file", async () => {
    expect(await loadRegionsFile(root, "eyeshine/regions", "home")).toEqual([]);
  });

  it("saves and loads rules", async () => {
    const rules: RegionRule[] = [
      { type: "ignore", selector: ".clock" },
      { type: "displacement", rect: { x: 1, y: 2, width: 3, height: 4 }, maxShift: 5, maxDiffRatio: 0 },
    ];
    const file = await saveRegionsFile(root, "eyeshine/regions", "home", rules);
    expect(file).toBe(join(root, "eyeshine/regions/home.json"));
    const text = await readFile(file, "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(JSON.parse(text)).toEqual({
      $schema: "https://cdn.jsdelivr.net/npm/eyeshine/schemas/regions.schema.json",
      version: 1,
      checkId: "home",
      regions: rules,
    });
    expect(await readdir(join(root, "eyeshine/regions"))).toEqual(["home.json"]);
    expect(await loadRegionsFile(root, "eyeshine/regions", "home")).toEqual(rules);
  });

  it("rejects invalid files", async () => {
    await mkdir(join(root, "r"));
    await writeFile(join(root, "r/a.json"), "{ not json");
    await writeFile(
      join(root, "r/b.json"),
      JSON.stringify({ version: 1, checkId: "b", regions: [{ type: "ignore" }] }),
    );
    await writeFile(join(root, "r/c.json"), JSON.stringify({ version: 1, checkId: "other", regions: [] }));
    await expect(loadRegionsFile(root, "r", "a")).rejects.toThrow();
    await expect(loadRegionsFile(root, "r", "b")).rejects.toThrow(
      /b\.json is invalid: regions\.0\.selector: A region needs exactly one target/,
    );
    await expect(loadRegionsFile(root, "r", "c")).rejects.toThrow(/checkId/);
  });

  it("validates rules before saving", async () => {
    await expect(saveRegionsFile(root, "r", "x", [{ type: "ignore" } as RegionRule])).rejects.toThrow();
  });
});

describe("unmatchedWarnings", () => {
  it("names the rules whose selector matched nothing, once each", () => {
    const rules: RegionRule[] = [
      { type: "ignore", selector: ".typo" },
      { type: "ignore", selector: ".typo" },
      { type: "ai", name: "clock", selector: ".typo", prompt: "p" },
      { type: "ignore", selector: ".found" },
      { type: "ignore", rect: rectAt(0) },
    ];
    expect(unmatchedWarnings(rules, [".typo"])).toEqual([
      'Selector ".typo" (ignore region) matches no element: the rule was not applied',
      'Selector ".typo" (ai region "clock") matches no element: the rule was not applied',
    ]);
    expect(unmatchedWarnings(rules, [])).toEqual([]);
  });

  it("accepts elements declared optional", () => {
    expect(unmatchedWarnings([{ type: "ignore", selector: ".banner", optional: true }], [".banner"])).toEqual(
      [],
    );
  });
});
