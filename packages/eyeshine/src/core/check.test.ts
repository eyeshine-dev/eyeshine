import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createImage, encodePng } from "../engine/image";
import type { RgbaImage } from "../engine/types";
import {
  type CheckRequest,
  claimCheckId,
  collectRules,
  describeError,
  orRecordError,
  portableTest,
  recordCheckError,
  runCheck,
} from "./check";
import { saveRegionsFile } from "./regions";
import { beginRun, finalizeRun } from "./run-store";
import { resolveConfig } from "./schema/config";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-check-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const ENV = { browser: "chromium", viewport: { width: 40, height: 30 }, platform: "linux" };
const FP = "chromium-40x30@1x-linux";

function png(img: RgbaImage): Uint8Array {
  return encodePng(img);
}

function withDot(x: number, y: number, size = 1): RgbaImage {
  const img = createImage(40, 30);
  for (let dy = 0; dy < size; dy++)
    for (let dx = 0; dx < size; dx++) img.data.set([0, 0, 0, 255], ((y + dy) * 40 + x + dx) * 4);
  return img;
}

function request(image: RgbaImage, overrides: Partial<CheckRequest> = {}): CheckRequest {
  return {
    rootDir: root,
    config: resolveConfig(),
    runner: "cli",
    test: { title: "hero", titlePath: ["home", "hero"] },
    index: 0,
    rules: [],
    capture: { png: png(image), dpr: 1, selectorRects: {}, environment: ENV },
    updateMode: "missing",
    ci: false,
    ...overrides,
  };
}

const baselineFile = () => join(root, "eyeshine/baselines", FP, "home--hero.png");

describe("portableTest", () => {
  const meta = (file?: string) => ({ title: "t", titlePath: ["t"], ...(file !== undefined ? { file } : {}) });
  it("keeps test files relative to the project and never leaks machine paths", () => {
    expect(portableTest(meta("/work/app/e2e/home.spec.ts"), "/work/app").file).toBe("e2e/home.spec.ts");
    expect(portableTest(meta("cypress\\e2e\\home.cy.ts"), "/work/app").file).toBe("cypress/e2e/home.cy.ts");
    expect(portableTest(meta("/home/runner/secret/x.spec.ts"), "/work/app").file).toBe("x.spec.ts");
    expect(portableTest(meta("C:\\Users\\ana\\x.spec.ts"), "/work/app").file).toBe("x.spec.ts");
    expect(portableTest(meta(), "/work/app")).toEqual(meta());
  });

  it("is applied to every check", async () => {
    const out = await runCheck(request(createImage(40, 30), { test: meta(join(root, "e2e/home.spec.ts")) }));
    expect(out.check.test.file).toBe("e2e/home.spec.ts");
  });
});

describe("runCheck", () => {
  it("writes a new baseline locally when none exists", async () => {
    const out = await runCheck(request(createImage(40, 30)));
    expect(out.pass).toBe(true);
    expect(out.check).toMatchObject({
      id: "home--hero",
      name: "home--hero",
      fingerprint: FP,
      status: "new",
      baseline: { path: `eyeshine/baselines/${FP}/home--hero.png`, source: "exact" },
      artifacts: { actual: "home--hero/actual.png" },
      image: { width: 40, height: 30, dpr: 1 },
    });
    expect(existsSync(baselineFile())).toBe(true);
    const saved = JSON.parse(await readFile(join(root, ".eyeshine/current/checks/home--hero.json"), "utf8"));
    expect(saved.status).toBe("new");
  });

  it("fails on CI when the baseline is missing", async () => {
    const out = await runCheck(request(createImage(40, 30), { ci: true }));
    expect(out.pass).toBe(false);
    expect(out.check.status).toBe("failed");
    expect(out.message).toMatch(/No baseline/);
    expect(existsSync(baselineFile())).toBe(false);
  });

  it("supports write-and-fail and update mode none", async () => {
    const wf = await runCheck(
      request(createImage(40, 30), { config: resolveConfig({ missingBaseline: "write-and-fail" }) }),
    );
    expect([wf.check.status, wf.pass]).toEqual(["new", false]);
    await rm(baselineFile());
    const none = await runCheck(request(createImage(40, 30), { updateMode: "none" }));
    expect([none.check.status, none.pass]).toEqual(["failed", false]);
  });

  it("passes when the capture matches the baseline", async () => {
    await runCheck(request(createImage(40, 30)));
    const out = await runCheck(request(createImage(40, 30)));
    expect(out.pass).toBe(true);
    expect(out.check.status).toBe("passed");
    expect(out.check.artifacts).toEqual({
      actual: "home--hero/actual.png",
      baseline: "home--hero/baseline.png",
    });
    expect(out.files.diff).toBeUndefined();
    expect(out.check.review?.evidenceHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("fails with a diff image when pixels change", async () => {
    await runCheck(request(createImage(40, 30)));
    const out = await runCheck(request(withDot(10, 10, 2)));
    expect(out.pass).toBe(false);
    expect(out.check.status).toBe("failed");
    expect(out.message).toMatch(/4 pixels differ/);
    expect(out.check.clusters).toEqual([{ rect: { x: 10, y: 10, width: 2, height: 2 }, pixelCount: 4 }]);
    expect(out.check.artifacts.diff).toBe("home--hero/diff.png");
    expect(existsSync(out.files.diff ?? "")).toBe(true);
  });

  it("applies selector regions and region sidecar files", async () => {
    await runCheck(request(createImage(40, 30)));
    const ignored = await runCheck(
      request(withDot(10, 10, 2), {
        rules: [{ type: "ignore", selector: ".clock" }],
        capture: {
          png: png(withDot(10, 10, 2)),
          dpr: 1,
          selectorRects: { ".clock": [{ x: 8, y: 8, width: 6, height: 6 }] },
          environment: ENV,
        },
      }),
    );
    expect(ignored.check.status).toBe("passed");
    expect(ignored.check.regions[0]).toMatchObject({
      type: "ignore",
      selector: ".clock",
      passed: true,
      diffPixels: 4,
    });

    await saveRegionsFile(root, "eyeshine/regions", "home--hero", [
      { type: "ignore", rect: { x: 0, y: 0, width: 20, height: 20 } },
    ]);
    const rules = await collectRules(root, resolveConfig(), "home--hero", []);
    expect(rules).toHaveLength(1);
    expect((await runCheck(request(withDot(10, 10, 2), { rules }))).check.status).toBe("passed");
  });

  it("updates the baseline in 'changed' and 'all' modes", async () => {
    await runCheck(request(createImage(40, 30)));
    const changed = await runCheck(request(withDot(1, 1), { updateMode: "changed" }));
    expect([changed.check.status, changed.pass]).toEqual(["passed", true]);
    expect(changed.message).toMatch(/Baseline updated/);
    expect((await runCheck(request(withDot(1, 1)))).check.status).toBe("passed");
    const all = await runCheck(request(createImage(40, 30), { updateMode: "all" }));
    expect(all.message).toBe("Baseline updated");
    expect((await runCheck(request(createImage(40, 30)))).check.status).toBe("passed");
  });

  it("uses fallback baselines only when enabled", async () => {
    await runCheck(
      request(createImage(40, 30), {
        capture: {
          png: png(createImage(40, 30)),
          dpr: 1,
          selectorRects: {},
          environment: { ...ENV, browser: "firefox" },
        },
      }),
    );
    const off = await runCheck(request(createImage(40, 30), { ci: true }));
    expect(off.check.status).toBe("failed");
    const on = await runCheck(
      request(createImage(40, 30), { ci: true, config: resolveConfig({ fallback: "any-fingerprint" }) }),
    );
    expect(on.check.status).toBe("passed");
    expect(on.check.baseline.source).toBe("fallback");
    expect(on.message).toMatch(/compared with baseline of firefox-40x30@1x-linux/);
  });

  it("reports size changes", async () => {
    await runCheck(request(createImage(40, 30)));
    const out = await runCheck(request(createImage(40, 31)));
    expect(out.check.status).toBe("failed");
    expect(out.message).toMatch(/size changed/);
  });

  it("joins an existing run and is finalised with it", async () => {
    await beginRun(root, ".eyeshine", {
      id: "20261214-120000-abcd",
      runner: "cli",
      startedAt: "2026-12-14T12:00:00.000Z",
    });
    await runCheck(request(createImage(40, 30)));
    const { manifest } = await finalizeRun(root, ".eyeshine", { toolVersion: "0.0.0" });
    expect(manifest.run.id).toBe("20261214-120000-abcd");
    expect(manifest.summary).toMatchObject({ total: 1, new: 1 });
  });
});

describe("checks that could not run", () => {
  const manifestOfRun = async () => (await finalizeRun(root, ".eyeshine", { toolVersion: "0.0.0" })).manifest;

  it("records an unreadable baseline as an error, names the file and rethrows", async () => {
    await runCheck(request(createImage(40, 30)));
    await writeFile(baselineFile(), "version https://git-lfs.github.com/spec/v1");
    const message = new RegExp(
      `The baseline eyeshine/baselines/${FP}/home--hero.png cannot be read \\(.+delete it`,
    );
    await expect(runCheck(request(createImage(40, 30)))).rejects.toThrow(message);
    const { checks, summary } = await manifestOfRun();
    expect(summary).toMatchObject({ total: 1, passed: 0, error: 1 });
    expect(checks[0]).toMatchObject({
      id: "home--hero",
      fingerprint: FP,
      status: "error",
      message: expect.stringMatching(/^The check could not run: The baseline eyeshine/),
      artifacts: { actual: "home--hero/actual.png" },
    });
    expect(checks[0]?.artifacts.baseline).toBeUndefined();
  });

  it("records what fails before the comparison, and a later attempt replaces it", async () => {
    const identity = request(createImage(40, 30));
    await expect(
      orRecordError(identity, async () => {
        throw new Error("page.screenshot: Timeout 5000ms exceeded.\nCall log:\n  - taking page screenshot");
      }),
    ).rejects.toThrow(/Call log/);
    const file = join(root, ".eyeshine/current/checks/home--hero.json");
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({
      status: "error",
      message: "The check could not run: page.screenshot: Timeout 5000ms exceeded.",
      fingerprint: "unknown",
    });
    expect(await orRecordError(identity, async () => 7)).toBe(7);
    await runCheck(identity);
    expect((await manifestOfRun()).summary).toMatchObject({ total: 1, new: 1, error: 0 });
  });

  it("never hides the original error when it cannot be recorded", async () => {
    await writeFile(join(root, ".eyeshine"), "a file where the output directory should be");
    await expect(recordCheckError(request(createImage(40, 30)), new Error("boom"))).resolves.toBeUndefined();
    await expect(
      orRecordError(request(createImage(40, 30)), async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });

  it("names the invalid regions file without machine paths", async () => {
    const config = resolveConfig();
    await mkdir(join(root, config.regionsDir), { recursive: true });
    await writeFile(join(root, config.regionsDir, "home--hero.json"), JSON.stringify({ regions: [] }));
    const identity = request(createImage(40, 30));
    await expect(orRecordError(identity, () => collectRules(root, config, "home--hero", []))).rejects.toThrow(
      /is invalid/,
    );
    const message = (await manifestOfRun()).checks[0]?.message ?? "";
    expect(message).toContain(join(config.regionsDir, "home--hero.json"));
    expect(message).toContain("version: ");
    expect(message).not.toContain(root);
  });

  it("describes errors in one safe line", () => {
    const esc = String.fromCharCode(27);
    expect(describeError(new Error(`${esc}[31mred${esc}[39m\nmore`), "/work/app")).toBe("red");
    expect(describeError(new Error(`open '${join(homedir(), "x.png")}'`), "/work/app")).toBe(
      `open '${join("~", "x.png")}'`,
    );
    expect(describeError("plain", "/work/app")).toBe("plain");
    expect(describeError(new Error(""), "/work/app")).toBe("Unknown error");
    expect(describeError(new Error("x".repeat(900)), "/work/app")).toHaveLength(500);
  });
});

describe("regions of the project", () => {
  const config = resolveConfig({
    ignore: [".clock"],
    regions: [{ type: "tolerance", selector: ".ad", maxDiffRatio: 0.5 }],
  });
  const at = { x: 8, y: 8, width: 6, height: 6 };
  const capture = (extra: Partial<CheckRequest["capture"]> = {}) => ({
    png: png(withDot(10, 10, 2)),
    dpr: 1,
    selectorRects: { ".clock": [at], ".ad": [] },
    unmatchedSelectors: [".ad"],
    environment: ENV,
    ...extra,
  });

  it("apply to every check, without a word about the ones that a page does not have", async () => {
    await runCheck(request(createImage(40, 30)));
    const rules = await collectRules(root, config, "home--hero", []);
    const { check } = await runCheck(request(createImage(40, 30), { config, rules, capture: capture() }));
    expect(check.status).toBe("passed");
    expect(check.regions.map((r) => [r.type, r.selector, r.passed])).toEqual([["ignore", ".clock", true]]);
    expect(check).not.toHaveProperty("warnings");
  });

  it("give way to a rule of the test, or of its regions file, for the same selector", async () => {
    const own = { type: "ai" as const, selector: ".clock", prompt: "Any time" };
    const types = async (code: CheckRequest["rules"]) =>
      (await collectRules(root, config, "home--hero", code)).map((rule) => `${rule.type} ${rule.selector}`);
    expect(await types([])).toEqual(["ignore .clock", "tolerance .ad"]);
    expect(await types([own])).toEqual(["tolerance .ad", "ai .clock"]);
    await saveRegionsFile(root, "eyeshine/regions", "home--hero", [{ type: "ignore", selector: ".ad" }]);
    expect(await types([own])).toEqual(["ai .clock", "ignore .ad"]);
  });

  it("need a selector", () => {
    const rect = { x: 0, y: 0, width: 1, height: 1 };
    expect(() => resolveConfig({ regions: [{ type: "ignore", rect }] })).toThrow(
      "Regions of the project need a `selector`",
    );
  });
});

describe("variants and clashes", () => {
  const identity = (title: string, extra: Partial<CheckRequest> = {}) =>
    request(createImage(40, 30), {
      test: { title, titlePath: ["price", title], file: "price.spec.ts" },
      ...extra,
    });
  const start = () =>
    beginRun(root, ".eyeshine", { id: "run-1", runner: "playwright", startedAt: "2026-12-14T10:00:00.000Z" });
  const finish = async () => (await finalizeRun(root, ".eyeshine", { toolVersion: "0.0.0" })).manifest;

  it("keep the failure of a project when another one passes, on the same baseline id", async () => {
    await start();
    await runCheck(request(createImage(40, 30), { variant: "mobile" }));
    await runCheck(request(withDot(5, 5, 4), { variant: "mobile" }));
    const desktop = { ...ENV, viewport: { width: 1280, height: 720 } };
    const capture = { png: png(createImage(40, 30)), dpr: 1, selectorRects: {}, environment: desktop };
    const out = await runCheck(request(createImage(40, 30), { variant: "desktop", capture }));
    expect(out.check.baseline.path).toBe("eyeshine/baselines/chromium-1280x720@1x-linux/home--hero.png");
    const { checks, summary } = await finish();
    expect(checks.map((c) => [c.id, c.status, c.artifacts.actual])).toEqual([
      ["home--hero.desktop", "new", "home--hero.desktop/actual.png"],
      ["home--hero.mobile", "failed", "home--hero.mobile/actual.png"],
    ]);
    expect(summary).toMatchObject({ total: 2, failed: 1 });
  });

  it("stop the second of two tests with the same id, and keep the result of the first", async () => {
    await start();
    const [euros, dollars] = [identity("total (€)"), identity("total ($)")];
    expect(await claimCheckId(euros)).toBe("price--total");
    await runCheck(euros);
    await expect(claimCheckId(dollars)).rejects.toThrow(
      'Two checks would share the baseline "price--total": "total ($)" in price.spec.ts and "total (€)" in price.spec.ts. Give one of them a name, or change its title.',
    );
    const { checks } = await finish();
    expect(checks.map((c) => c.status)).toEqual(["new", "error"]);
    expect(checks[1]).toMatchObject({
      id: expect.stringMatching(/^price--total_clash-/),
      message: expect.stringContaining("Two checks would share the baseline"),
    });
  });

  it("do not mistake the projects, retries and repetitions of a test for a clash", async () => {
    await start();
    const test = { title: "t", titlePath: ["price", "t"], file: join(root, "price.spec.ts") };
    const run = (extra: object, variant?: string) =>
      claimCheckId(identity("t", { test: { ...test, ...extra }, ...(variant ? { variant } : {}) }));
    const ids = [await run({ project: "a" }, "a"), await run({ project: "b" }, "b"), await run({ retry: 1 })];
    expect(new Set(ids)).toEqual(new Set(["price--t"]));
    await expect(run({ file: join(root, "other/price.spec.ts") })).rejects.toThrow("in other/price.spec.ts");
  });
});

describe("warnings", () => {
  it("records selectors that match nothing without changing the result", async () => {
    const rules: CheckRequest["rules"] = [
      { type: "ignore", selector: ".typo" },
      { type: "ignore", selector: ".banner", optional: true },
    ];
    const capture = {
      png: png(createImage(40, 30)),
      dpr: 1,
      selectorRects: { ".typo": [], ".banner": [] },
      unmatchedSelectors: [".typo", ".banner"],
      environment: ENV,
    };
    const first = await runCheck(request(createImage(40, 30), { rules, capture }));
    expect(first.check.status).toBe("new");
    const again = await runCheck(request(createImage(40, 30), { rules, capture }));
    expect(again).toMatchObject({ pass: true, check: { status: "passed" } });
    for (const { check } of [first, again])
      expect(check.warnings).toEqual([
        'Selector ".typo" (ignore region) matches no element: the rule was not applied',
      ]);
    expect(again.check.regions.map((region) => region.selector)).toEqual([".typo"]);
    const clean = await runCheck(request(createImage(40, 30)));
    expect(clean.check).not.toHaveProperty("warnings");
  });
});
