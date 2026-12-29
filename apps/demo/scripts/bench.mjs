// Performance benchmarks of the comparison engine (the part of every check that does not depend on the browser).
//
//   pnpm --filter eyeshine build && node scripts/bench.mjs [--runs 15] [--json results.json]
//
// Synthetic, deterministic "pages" (seeded), so the numbers compare across machines and commits.
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import { engine } from "eyeshine";

/** Comparison options = the configuration defaults (core/schema/config.ts). */
export const OPTIONS = { threshold: 0.1, includeAA: false, maxDiffRatio: 0, clusterMergeDistance: 8 };

/** Image sizes measured: viewport, full HD, a long full page and 4K. */
export const SIZES = [
  [1280, 800],
  [1920, 1080],
  [1280, 6000],
  [3840, 2160],
];

/** Scenarios applied to the actual image (see mutate). */
export const SCENARIOS = ["identical", "small-change", "large-change", "noise"];

/**
 * Seeded pseudo-random generator: returns a function giving numbers in [0, 1).
 * state starts at `seed >>> 0`; each call: state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32.
 */
export function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/**
 * A deterministic page-like RGBA image (engine.createImage(width, height) then filled): white background; every row y
 * with `y % 24 < 14` is a "text line" where, along x, words alternate with gaps: starting at x = 16, repeatedly a word
 * of length 12 + floor(rand() * 60) pixels painted (34, 34, 34, 255), then a gap of 8 + floor(rand() * 10) pixels,
 * until x >= width - 16 (clip words at width - 16). Rows of one text line (same `Math.floor(y / 24)`) share the same
 * word layout: draw rand from `lcg(seed + Math.floor(y / 24))` restarted for every row of the line.
 */
export function syntheticPage(width, height, seed) {
  const image = engine.createImage(width, height, [255, 255, 255, 255]);
  const { data } = image;
  for (let y = 0; y < height; y++) {
    if (y % 24 >= 14) continue;
    const rand = lcg(seed + Math.floor(y / 24));
    let x = 16;
    while (x < width - 16) {
      const len = 12 + Math.floor(rand() * 60);
      const end = Math.min(x + len, width - 16);
      for (let px = x; px < end; px++) {
        const offset = (y * width + px) * 4;
        data[offset] = 34;
        data[offset + 1] = 34;
        data[offset + 2] = 34;
        data[offset + 3] = 255;
      }
      x += len;
      const gap = 8 + Math.floor(rand() * 10);
      x += gap;
    }
  }
  return image;
}

/**
 * A modified copy of `image` (the input is never changed):
 * - "identical": an exact copy
 * - "small-change": RGB inverted (v → 255 - v) in the rectangle x 40..159, y 40..59 (clipped to the image)
 * - "large-change": RGB inverted in rows Math.floor(height / 2) .. height - 1
 * - "noise": Math.floor(width * height / 100) pixels picked with lcg(seed) (index = Math.floor(rand() * width * height))
 *   get +3 on R, G and B, capped at 255 — like anti-aliasing jitter, below the default threshold
 * - other → throws `new Error("Unknown scenario: <scenario>")`
 */
export function mutate(image, scenario, seed) {
  const copy = { width: image.width, height: image.height, data: new Uint8Array(image.data) };
  const { width, height, data } = copy;
  if (scenario === "identical") {
    return copy;
  }
  if (scenario === "small-change") {
    const xEnd = Math.min(160, width);
    const yEnd = Math.min(60, height);
    for (let y = 40; y < yEnd; y++) {
      for (let x = 40; x < xEnd; x++) {
        const offset = (y * width + x) * 4;
        data[offset] = 255 - data[offset];
        data[offset + 1] = 255 - data[offset + 1];
        data[offset + 2] = 255 - data[offset + 2];
      }
    }
    return copy;
  }
  if (scenario === "large-change") {
    for (let y = Math.floor(height / 2); y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        data[offset] = 255 - data[offset];
        data[offset + 1] = 255 - data[offset + 1];
        data[offset + 2] = 255 - data[offset + 2];
      }
    }
    return copy;
  }
  if (scenario === "noise") {
    const rand = lcg(seed);
    const total = width * height;
    const count = Math.floor(total / 100);
    for (let i = 0; i < count; i++) {
      const p = Math.floor(rand() * width * height);
      const offset = p * 4;
      data[offset] = Math.min(255, data[offset] + 3);
      data[offset + 1] = Math.min(255, data[offset + 1] + 3);
      data[offset + 2] = Math.min(255, data[offset + 2] + 3);
    }
    return copy;
  }
  throw new Error(`Unknown scenario: ${scenario}`);
}

/**
 * Summary of timings in milliseconds: `{ runs, min, median, p95, mean }`, every value rounded to 2 decimals
 * (Math.round(v * 100) / 100). median: middle of the sorted samples (mean of the two middle ones for an even count);
 * p95: sorted[Math.ceil(0.95 * runs) - 1]. Empty samples → throws `new Error("No samples")`.
 */
export function stats(samples) {
  if (samples.length === 0) {
    throw new Error("No samples");
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const runs = sorted.length;
  const middle = Math.floor(runs / 2);
  const median = runs % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
  const mean = sorted.reduce((sum, value) => sum + value, 0) / runs;
  const round = (value) => Math.round(value * 100) / 100;
  return {
    runs,
    min: round(sorted[0]),
    median: round(median),
    p95: round(sorted[Math.ceil(0.95 * runs) - 1]),
    mean: round(mean),
  };
}

/**
 * Markdown report. `meta` = `{ node, platform, cpu, runs }`; `rows` = `[{ name, width, height, median, p95 }]`.
 * Output, lines joined with "\n" and a final "\n":
 * `Node <node> · <platform> · <cpu> · <runs> runs per case (median and p95, ms)` (· is U+00B7), an empty line,
 * `| Case | Size | Megapixels | Median (ms) | p95 (ms) | Megapixels/s |`,
 * `| --- | --- | ---: | ---: | ---: | ---: |`,
 * then one row per entry: `| <name> | <width>×<height> | <mp.toFixed(2)> | <median.toFixed(1)> | <p95.toFixed(1)> |
 * <rate> |` where × is U+00D7, mp = width * height / 1e6 and rate = Math.round(mp / (median / 1000)) (or "—" (U+2014)
 * when median is 0).
 */
export function renderBenchMarkdown(rows, meta) {
  const lines = [
    `Node ${meta.node} · ${meta.platform} · ${meta.cpu} · ${meta.runs} runs per case (median and p95, ms)`,
    "",
    "| Case | Size | Megapixels | Median (ms) | p95 (ms) | Megapixels/s |",
    "| --- | --- | ---: | ---: | ---: | ---: |",
  ];
  for (const row of rows) {
    const mp = (row.width * row.height) / 1e6;
    const rate = row.median === 0 ? "—" : String(Math.round(mp / (row.median / 1000)));
    lines.push(
      `| ${row.name} | ${row.width}×${row.height} | ${mp.toFixed(2)} | ${row.median.toFixed(1)} | ${row.p95.toFixed(1)} | ${rate} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** Times `fn` `runs` times after 2 warm-up calls (performance.now()), returning stats(samples). */
export function measure(fn, runs) {
  fn();
  fn();
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  return stats(samples);
}

/**
 * Runs the benchmarks (default 15 runs, `--runs <n>`; `--json <file>` also writes `{ meta, rows }`) and prints the
 * Markdown report. Cases, in this order, each named as shown:
 * - for each size of SIZES and each scenario of SCENARIOS: `compare, <scenario>` — engine.compare(baseline, actual, [],
 *   OPTIONS) with baseline = syntheticPage(w, h, 1) and actual = mutate(baseline, scenario, 2)
 * - 1920×1080: `compare, small-change, 20 ignore regions` — regions `{ index: i, kind: "ignore", rect: { x: (i % 5) * 380,
 *   y: Math.floor(i / 5) * 260 + 200, width: 120, height: 40 } }` for i = 0..19
 * - 1920×1080: `diff image` — engine.renderDiff(actual, mask) for the large-change comparison's mask
 * - 1920×1080: `PNG encode` (engine.encodePng(baseline)) and `PNG decode` (engine.decodePng of those bytes)
 * meta = { node: process.version, platform: `${process.platform}-${process.arch}`, cpu: cpus()[0]?.model.trim() ??
 * "unknown", runs }. Returns 0.
 */
export function main(argv = process.argv.slice(2)) {
  let runs = 15;
  let jsonFile = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--runs" && i + 1 < argv.length) {
      runs = Number(argv[i + 1]);
      i += 1;
    } else if (argv[i] === "--json" && i + 1 < argv.length) {
      jsonFile = argv[i + 1];
      i += 1;
    }
  }

  const rows = [];
  for (const [width, height] of SIZES) {
    const baseline = syntheticPage(width, height, 1);
    for (const scenario of SCENARIOS) {
      const actual = mutate(baseline, scenario, 2);
      const result = measure(() => engine.compare(baseline, actual, [], OPTIONS), runs);
      rows.push({
        name: `compare, ${scenario}`,
        width,
        height,
        median: result.median,
        p95: result.p95,
      });
    }
  }

  // 1920×1080 extras: ignore regions, diff rendering and the PNG codec.
  const hdWidth = 1920;
  const hdHeight = 1080;
  const hdBaseline = syntheticPage(hdWidth, hdHeight, 1);

  const smallActual = mutate(hdBaseline, "small-change", 2);
  const regions = [];
  for (let i = 0; i < 20; i++) {
    regions.push({
      index: i,
      kind: "ignore",
      rect: { x: (i % 5) * 380, y: Math.floor(i / 5) * 260 + 200, width: 120, height: 40 },
    });
  }
  const regionsResult = measure(() => engine.compare(hdBaseline, smallActual, regions, OPTIONS), runs);
  rows.push({
    name: "compare, small-change, 20 ignore regions",
    width: hdWidth,
    height: hdHeight,
    median: regionsResult.median,
    p95: regionsResult.p95,
  });

  const largeActual = mutate(hdBaseline, "large-change", 2);
  const { mask } = engine.compare(hdBaseline, largeActual, [], OPTIONS);
  const diffResult = measure(() => engine.renderDiff(largeActual, mask), runs);
  rows.push({
    name: "diff image",
    width: hdWidth,
    height: hdHeight,
    median: diffResult.median,
    p95: diffResult.p95,
  });

  const encodeResult = measure(() => engine.encodePng(hdBaseline), runs);
  rows.push({
    name: "PNG encode",
    width: hdWidth,
    height: hdHeight,
    median: encodeResult.median,
    p95: encodeResult.p95,
  });
  const pngBytes = engine.encodePng(hdBaseline);
  const decodeResult = measure(() => engine.decodePng(pngBytes), runs);
  rows.push({
    name: "PNG decode",
    width: hdWidth,
    height: hdHeight,
    median: decodeResult.median,
    p95: decodeResult.p95,
  });

  const meta = {
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    cpu: cpus()[0]?.model.trim() ?? "unknown",
    runs,
  };
  if (jsonFile !== null) {
    writeFileSync(jsonFile, `${JSON.stringify({ meta, rows }, null, 2)}\n`);
  }
  process.stdout.write(renderBenchMarkdown(rows, meta));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main());
