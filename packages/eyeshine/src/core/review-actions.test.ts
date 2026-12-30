import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createImage, decodePng, encodePng } from "../engine/image";
import { readLedger } from "./review";
import { applyReviewActions } from "./review-actions";
import { beginRun, finalizeRun, writeCheck } from "./run-store";
import { resolveConfig } from "./schema/config";
import type { CheckResult, RunManifest } from "./schema/manifest";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-actions-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const config = resolveConfig({});
const AT = "2026-12-14T12:00:00.000Z";

function check(id: string, status: CheckResult["status"] = "ai-rescued"): CheckResult {
  return {
    id,
    name: id,
    test: { title: id, titlePath: [id] },
    fingerprint: "chrome-1280x800@1x-linux",
    status,
    baseline: { source: "exact" },
    artifacts: { actual: `checks/${id}/actual.png` },
    regions: [],
    clusters: [],
    review: { required: status === "ai-rescued", evidenceHash: `ev-${id}` },
    durationMs: 1,
  };
}

async function finalised(
  checks: CheckResult[],
  report = false,
): Promise<{ manifest: RunManifest; dir: string }> {
  await beginRun(root, ".eyeshine", {
    id: "20261214-110000-cccc",
    runner: "cli",
    startedAt: "2026-12-14T11:00:00.000Z",
  });
  for (const c of checks) {
    await writeCheck(root, ".eyeshine", c);
    await mkdir(join(root, ".eyeshine", "current", "checks", c.id), { recursive: true });
    await writeFile(
      join(root, ".eyeshine", "current", "checks", c.id, "actual.png"),
      encodePng(createImage(4, 3)),
    );
  }
  const run = await finalizeRun(root, ".eyeshine", { toolVersion: "0.0.0" });
  if (report) await writeFile(join(run.dir, "report.html"), "old");
  return run;
}

describe("applyReviewActions", () => {
  it("makes a capture without a baseline the first one", async () => {
    const { review: _, ...first } = check("home--new", "failed");
    const run = await finalised([{ ...first, baseline: { source: "none" } }]);
    const { manifest, lines } = await applyReviewActions({
      rootDir: root,
      config,
      runDir: run.dir,
      manifest: run.manifest,
      action: "update",
      checkIds: ["home--new"],
      by: "ana",
    });
    const path = "eyeshine/baselines/chrome-1280x800@1x-linux/home--new.png";
    expect(lines).toEqual([`update: home--new → ${path}`]);
    expect(existsSync(join(root, path))).toBe(true);
    expect(manifest.checks[0]?.review).toMatchObject({ required: false, decision: { action: "update" } });
  });

  it("approves checks, records them and rewrites the manifest and the report", async () => {
    const run = await finalised([check("home"), check("menu"), check("book", "failed")], true);
    const result = await applyReviewActions({
      rootDir: root,
      config,
      runDir: run.dir,
      manifest: run.manifest,
      action: "approve",
      checkIds: ["home", "menu", "home"],
      by: "raul",
      reason: "noise",
      at: AT,
    });
    expect(result.lines).toEqual(["approve: home", "approve: menu"]);
    expect(result.manifest.summary.pendingReview).toBe(0);
    expect(result.manifest.checks.find((c) => c.id === "home")?.review?.decision).toEqual({
      action: "approve",
      by: "raul",
      at: AT,
      reason: "noise",
      evidenceHash: "ev-home",
    });
    const onDisk = JSON.parse(await readFile(join(run.dir, "manifest.json"), "utf8")) as RunManifest;
    expect(onDisk).toEqual(result.manifest);
    expect(existsSync(join(run.dir, "manifest.json.tmp"))).toBe(false);
    expect(await readFile(join(run.dir, "report.html"), "utf8")).toContain("<!doctype html>");
    expect((await readLedger(root, ".eyeshine")).decisions.map((d) => d.checkId)).toEqual(["home", "menu"]);
  });

  it("updates baselines from the run captures", async () => {
    const run = await finalised([check("book", "failed")]);
    const result = await applyReviewActions({
      rootDir: root,
      config,
      runDir: run.dir,
      manifest: run.manifest,
      action: "update",
      checkIds: ["book"],
      by: "raul",
    });
    expect(result.lines).toEqual(["update: book → eyeshine/baselines/chrome-1280x800@1x-linux/book.png"]);
    const png = decodePng(
      new Uint8Array(await readFile(join(root, "eyeshine/baselines/chrome-1280x800@1x-linux/book.png"))),
    );
    expect([png.width, png.height]).toEqual([4, 3]);
    expect(await readFile(join(run.dir, "report.html"), "utf8")).toContain("<!doctype html>");
    expect(result.manifest.checks[0]?.review?.decision?.action).toBe("update");
  });

  it("writes the baseline of a project under the id that the projects share", async () => {
    const of = (variant: string): CheckResult => ({ ...check(`book.${variant}`, "failed"), variant });
    const run = await finalised([of("mobile"), of("desktop")]);
    const base = { rootDir: root, config, runDir: run.dir, manifest: run.manifest, by: "raul" };
    const { lines } = await applyReviewActions({ ...base, action: "update", checkIds: ["book.mobile"] });
    expect(lines).toEqual(["update: book.mobile → eyeshine/baselines/chrome-1280x800@1x-linux/book.png"]);
    await expect(applyReviewActions({ ...base, action: "update", checkIds: ["book"] })).rejects.toThrow(
      'No check "book" in run 20261214-110000-cccc. It ran in several projects: book.desktop, book.mobile',
    );
  });

  it("validates every check before writing anything", async () => {
    const run = await finalised([check("home"), check("book", "failed")]);
    const base = { rootDir: root, config, runDir: run.dir, manifest: run.manifest, by: "raul" };
    await expect(
      applyReviewActions({ ...base, action: "approve", checkIds: ["home", "book"] }),
    ).rejects.toThrow('Cannot approve "book": its status is failed');
    await expect(applyReviewActions({ ...base, action: "approve", checkIds: ["nope"] })).rejects.toThrow(
      'No check "nope" in run 20261214-110000-cccc',
    );
    await expect(applyReviewActions({ ...base, action: "approve", checkIds: [] })).rejects.toThrow(TypeError);
    await expect(
      applyReviewActions({ ...base, by: " ", action: "reject", checkIds: ["home"] }),
    ).rejects.toThrow(/name/);
    expect((await readLedger(root, ".eyeshine")).decisions).toEqual([]);
    const onDisk = JSON.parse(await readFile(join(run.dir, "manifest.json"), "utf8")) as RunManifest;
    expect(onDisk.summary.pendingReview).toBe(1);
  });
});
