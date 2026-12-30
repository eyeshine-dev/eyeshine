import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeQuestions } from "./questions";
import {
  beginRun,
  beginRunSync,
  claimId,
  ensureCheckDir,
  ensureCurrentRun,
  finalizeRun,
  type RunInfo,
  readCurrentRun,
  readLatestManifest,
  readManifest,
  runPaths,
  summarize,
  writeCheck,
} from "./run-store";
import { resolveConfig } from "./schema/config";
import type { CheckResult } from "./schema/manifest";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-runs-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const info = (id: string): RunInfo => ({ id, runner: "playwright", startedAt: "2026-12-14T10:00:00.000Z" });

function check(id: string, status: CheckResult["status"], extra: Partial<CheckResult> = {}): CheckResult {
  return {
    id,
    name: id,
    test: { title: id, titlePath: [id] },
    fingerprint: "chromium-1280x720@1x-linux",
    status,
    baseline: { source: "exact" },
    artifacts: {},
    regions: [],
    clusters: [],
    durationMs: 5,
    ...extra,
  };
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

describe("runPaths", () => {
  it("resolves paths against the root dir", () => {
    // Built with the platform's path functions: on Windows "/repo" resolves to "<drive>:\\repo".
    const repo = resolve("/repo");
    expect(runPaths("/repo", ".eyeshine")).toEqual({
      root: join(repo, ".eyeshine"),
      current: join(repo, ".eyeshine", "current"),
      checks: join(repo, ".eyeshine", "current", "checks"),
      claims: join(repo, ".eyeshine", "current", "claims"),
      runs: join(repo, ".eyeshine", "runs"),
      latest: join(repo, ".eyeshine", "latest.json"),
    });
  });

  it("keeps absolute output dirs", () => {
    expect(runPaths("/repo", "/out").current).toBe(join(resolve("/out"), "current"));
  });
});

describe("beginRun / readCurrentRun", () => {
  it("creates the current run and clears a previous one", async () => {
    await mkdir(join(root, ".eyeshine/current/old"), { recursive: true });
    await writeFile(join(root, ".eyeshine/current/old/x.txt"), "x");
    const written = await beginRun(root, ".eyeshine", info("run-1"));
    expect(written).toEqual(info("run-1"));
    expect(await exists(join(root, ".eyeshine/current/old"))).toBe(false);
    expect(await exists(join(root, ".eyeshine/current/checks"))).toBe(true);
    expect(await readCurrentRun(root, ".eyeshine")).toEqual(info("run-1"));
  });

  it("returns null without a current run", async () => {
    expect(await readCurrentRun(root, ".eyeshine")).toBeNull();
  });
});

describe("ensureCheckDir", () => {
  it("creates the artifact directory of a check", async () => {
    await beginRun(root, ".eyeshine", info("run-1"));
    const dir = await ensureCheckDir(root, ".eyeshine", "home--hero");
    expect(dir).toBe(join(root, ".eyeshine/current/home--hero"));
    expect(await exists(dir)).toBe(true);
  });

  it("rejects unsafe ids", async () => {
    await expect(ensureCheckDir(root, ".eyeshine", "../x")).rejects.toThrow(TypeError);
    await expect(ensureCheckDir(root, ".eyeshine", "")).rejects.toThrow(TypeError);
  });
});

describe("writeCheck", () => {
  it("writes one JSON file per check and overwrites retries", async () => {
    await beginRun(root, ".eyeshine", info("run-1"));
    await writeCheck(root, ".eyeshine", check("home", "failed"));
    await writeCheck(root, ".eyeshine", check("home", "passed"));
    const files = await readdir(join(root, ".eyeshine/current/checks"));
    expect(files).toEqual(["home.json"]);
    const saved = JSON.parse(await readFile(join(root, ".eyeshine/current/checks/home.json"), "utf8"));
    expect(saved.status).toBe("passed");
  });

  it("fails without a current run", async () => {
    await expect(writeCheck(root, ".eyeshine", check("home", "passed"))).rejects.toThrow();
  });

  it("rejects invalid checks", async () => {
    await beginRun(root, ".eyeshine", info("run-1"));
    await expect(
      writeCheck(root, ".eyeshine", { ...check("home", "passed"), durationMs: -1 }),
    ).rejects.toThrow();
  });
});

describe("summarize", () => {
  it("counts statuses and pending reviews", () => {
    const decided = {
      required: true,
      evidenceHash: "h",
      decision: { action: "approve" as const, by: "raul", at: "2026-12-14T10:00:00.000Z", evidenceHash: "h" },
    };
    expect(
      summarize([
        check("a", "passed"),
        check("b", "passed"),
        check("c", "failed"),
        check("d", "new"),
        check("e", "ai-rescued", { review: { required: true, evidenceHash: "h" } }),
        check("f", "ai-rescued", { review: decided }),
        check("g", "ai-rescued", { review: { required: false, evidenceHash: "h" } }),
        check("h", "ai-rejected"),
        check("i", "error"),
      ]),
    ).toEqual({
      total: 9,
      passed: 2,
      failed: 1,
      new: 1,
      aiRescued: 3,
      aiRejected: 1,
      error: 1,
      pendingReview: 1,
    });
  });

  it("handles an empty run", () => {
    expect(summarize([])).toEqual({
      total: 0,
      passed: 0,
      failed: 0,
      new: 0,
      aiRescued: 0,
      aiRejected: 0,
      error: 0,
      pendingReview: 0,
    });
  });
});

describe("finalizeRun", () => {
  it("moves the current run, writes the manifest and latest.json", async () => {
    await beginRun(root, ".eyeshine", info("20261214-100000-aaaa"));
    const dir = await ensureCheckDir(root, ".eyeshine", "home");
    await writeFile(join(dir, "actual.png"), "png");
    await writeCheck(root, ".eyeshine", check("zeta", "failed"));
    await writeCheck(
      root,
      ".eyeshine",
      check("home", "passed", { artifacts: { actual: "home/actual.png" } }),
    );

    const result = await finalizeRun(root, ".eyeshine", {
      toolVersion: "1.2.3",
      finishedAt: "2026-12-14T10:05:00.000Z",
    });
    const runDir = join(root, ".eyeshine/runs/20261214-100000-aaaa");
    expect(result.dir).toBe(runDir);
    expect(result.manifest).toMatchObject({
      schemaVersion: 1,
      tool: { name: "eyeshine", version: "1.2.3" },
      run: { ...info("20261214-100000-aaaa"), finishedAt: "2026-12-14T10:05:00.000Z" },
      summary: { total: 2, passed: 1, failed: 1 },
    });
    expect(result.manifest.checks.map((c) => c.id)).toEqual(["home", "zeta"]);
    expect(await exists(join(root, ".eyeshine/current"))).toBe(false);
    expect(await exists(join(runDir, "home/actual.png"))).toBe(true);

    const onDisk = await readManifest(join(runDir, "manifest.json"));
    expect(onDisk).toEqual(result.manifest);
    expect(JSON.parse(await readFile(join(root, ".eyeshine/latest.json"), "utf8"))).toEqual({
      runId: "20261214-100000-aaaa",
      manifest: "runs/20261214-100000-aaaa/manifest.json",
    });
    expect(await readLatestManifest(root, ".eyeshine")).toEqual({ manifest: result.manifest, dir: runDir });
  });

  it("keeps the result of every project, and the plain id when there is only one", async () => {
    await beginRun(root, ".eyeshine", info("run-1"));
    const of = (id: string, variant: string, status: CheckResult["status"]) =>
      writeCheck(root, ".eyeshine", check(`${id}.${variant}`, status, { variant }));
    await of("home", "mobile", "failed");
    await of("home", "desktop", "passed");
    await of("menu", "desktop", "passed");
    const { manifest } = await finalizeRun(root, ".eyeshine", { toolVersion: "1.0.0" });
    expect(manifest.checks.map((c) => [c.id, c.variant, c.status])).toEqual([
      ["home.desktop", "desktop", "passed"],
      ["home.mobile", "mobile", "failed"],
      ["menu", undefined, "passed"],
    ]);
    expect(manifest.summary).toMatchObject({ total: 3, failed: 1 });
  });

  it("warns about regions of the configuration that matched nothing, only when a check differs", async () => {
    const config = resolveConfig({
      ignore: [".clock", ".clok"],
      regions: [{ type: "ignore", selector: ".ad" }],
    });
    const region = {
      index: 0,
      type: "ignore" as const,
      selector: ".clock",
      diffPixels: 0,
      diffRatio: 0,
      passed: true,
    };
    const seen = { regions: [{ ...region, rect: { x: 0, y: 0, width: 1, height: 1 } }] };
    const warningsWhen = async (status: CheckResult["status"]) => {
      await beginRun(root, ".eyeshine", info("run-1"));
      await writeCheck(root, ".eyeshine", check("home", status, seen));
      return (await finalizeRun(root, ".eyeshine", { toolVersion: "1.0.0", config })).manifest.warnings;
    };
    expect(await warningsWhen("passed")).toBeUndefined();
    // Nothing was compared, so nothing is known about the rules.
    expect([await warningsWhen("new"), await warningsWhen("error")]).toEqual([undefined, undefined]);
    expect(await warningsWhen("failed")).toEqual([
      'Selector ".clok" (ignore region of the configuration) matched nothing in any compared check',
      'Selector ".ad" (ignore region of the configuration) matched nothing in any compared check',
    ]);
  });

  it("drops the questions of an attempt that a retry replaced", async () => {
    const question = (key: string) => ({
      version: 1 as const,
      key: key.repeat(24),
      check: "home--page",
      subject: "whole image",
      request: { system: "s", parts: [] },
    });
    await beginRun(root, ".eyeshine", info("20261214-100000-aaaa"));
    await writeQuestions(join(root, ".eyeshine/current/questions"), [question("a"), question("b")]);
    const verdict = {
      kind: "rescue",
      explanation: "e",
      provider: "replay",
      model: "m",
      cacheKey: "k",
    } as const;
    await writeCheck(
      root,
      ".eyeshine",
      check("home--page", "failed", {
        ai: { verdicts: [{ ...verdict, cached: false, error: "e", unanswered: "b".repeat(24) }] },
      }),
    );
    const { dir } = await finalizeRun(root, ".eyeshine", { toolVersion: "1.0.0" });
    expect(await readdir(join(dir, "questions"))).toEqual([`${"b".repeat(24)}.question.json`]);
  });

  it("keeps only the newest runs", async () => {
    for (const id of ["20261214-100000-aaaa", "20261214-110000-bbbb", "20261214-120000-cccc"]) {
      await beginRun(root, ".eyeshine", info(id));
      await finalizeRun(root, ".eyeshine", { toolVersion: "1.0.0", keepRuns: 2 });
    }
    expect(await readdir(join(root, ".eyeshine/runs"))).toEqual([
      "20261214-110000-bbbb",
      "20261214-120000-cccc",
    ]);
  });

  it("fails without a current run", async () => {
    await expect(finalizeRun(root, ".eyeshine", { toolVersion: "1.0.0" })).rejects.toThrow();
  });

  it("returns null when nothing was finalised", async () => {
    expect(await readLatestManifest(root, ".eyeshine")).toBeNull();
  });
});

describe("claimId", () => {
  const owner = { file: "a.spec.ts", titlePath: ["a", "total (€)"] };
  const claim = (extra: object = {}) => claimId(root, ".eyeshine", "a--total", { ...owner, ...extra });

  it("finds another test with the same id, not the same test again", async () => {
    await beginRun(root, ".eyeshine", info("run-1"));
    expect(await claim()).toBeNull();
    expect(await claim()).toBeNull();
    expect(await claim({ titlePath: ["a", "total ($)"] })).toEqual(owner);
    expect(await claim()).toEqual({ ...owner, titlePath: ["a", "total ($)"] });
  });

  it("lets at least one of two simultaneous tests see the other", async () => {
    await beginRun(root, ".eyeshine", info("run-1"));
    const found = await Promise.all([claim(), claim({ name: "x" })]);
    expect(found.filter(Boolean).length).toBeGreaterThan(0);
  });

  it("is only kept while a run lasts", async () => {
    await ensureCurrentRun(root, ".eyeshine", "cypress");
    expect([await claim(), await claim({ name: "x" })]).toEqual([null, null]);
    beginRunSync(root, ".eyeshine", info("run-2"));
    await claim();
    const { dir } = await finalizeRun(root, ".eyeshine", { toolVersion: "1.0.0" });
    expect(await exists(join(dir, "claims"))).toBe(false);
  });
});

describe("ensureCurrentRun / beginRunSync", () => {
  it("creates a run only when none exists and never deletes one", async () => {
    const first = await ensureCurrentRun(root, ".eyeshine", "cli");
    expect(first.id).toMatch(/^\d{8}-\d{6}-[0-9a-f]{4}$/);
    await writeCheck(root, ".eyeshine", check("home", "passed"));
    const again = await ensureCurrentRun(root, ".eyeshine", "playwright");
    expect(again).toEqual(first);
    expect(await readdir(join(root, ".eyeshine/current/checks"))).toEqual(["home.json"]);
  });

  it("agrees on one run when called concurrently", async () => {
    const runs = await Promise.all([1, 2, 3, 4].map(() => ensureCurrentRun(root, ".eyeshine", "playwright")));
    expect(new Set(runs.map((r) => r.id)).size).toBe(1);
  });

  it("beginRunSync replaces the current run", async () => {
    await ensureCurrentRun(root, ".eyeshine", "cli");
    await writeCheck(root, ".eyeshine", check("old", "passed"));
    beginRunSync(root, ".eyeshine", info("sync-run"));
    expect(await readCurrentRun(root, ".eyeshine")).toEqual(info("sync-run"));
    expect(await readdir(join(root, ".eyeshine/current/checks"))).toEqual([]);
  });
});
