import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RunManifest } from "../core/schema/manifest";
import { listRuns, loadRun, toRunListItem } from "./runs";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-runs-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const summary = {
  total: 1,
  passed: 1,
  failed: 0,
  new: 0,
  aiRescued: 0,
  aiRejected: 0,
  error: 0,
  pendingReview: 0,
};

function manifest(id: string, startedAt: string, extra: Partial<RunManifest["run"]> = {}): RunManifest {
  return {
    schemaVersion: 1,
    tool: { name: "eyeshine", version: "0.0.0" },
    run: { id, runner: "playwright", startedAt, finishedAt: startedAt, ...extra },
    checks: [],
    summary,
  };
}

async function writeRun(id: string, content: unknown): Promise<void> {
  const dir = join(root, ".eyeshine", "runs", id);
  await mkdir(dir, { recursive: true });
  if (content !== undefined) {
    await writeFile(
      join(dir, "manifest.json"),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
}

describe("toRunListItem", () => {
  it("copies the run fields and the summary", () => {
    const ci = { provider: "github", sha: "abc", pr: 5 };
    expect(toRunListItem(manifest("r1", "2026-12-14T10:00:00.000Z", { ci }))).toEqual({
      id: "r1",
      runner: "playwright",
      startedAt: "2026-12-14T10:00:00.000Z",
      finishedAt: "2026-12-14T10:00:00.000Z",
      summary,
      ci,
    });
    const bare = manifest("r2", "2026-12-14T10:00:00.000Z");
    delete bare.run.finishedAt;
    expect(toRunListItem(bare)).toEqual({
      id: "r2",
      runner: "playwright",
      startedAt: "2026-12-14T10:00:00.000Z",
      summary,
    });
  });
});

describe("listRuns", () => {
  it("lists valid runs newest first and skips broken ones", async () => {
    expect(await listRuns(root, ".eyeshine")).toEqual([]);
    await writeRun("20261214-100000-aaaa", manifest("20261214-100000-aaaa", "2026-12-14T10:00:00.000Z"));
    await writeRun("20261214-120000-bbbb", manifest("20261214-120000-bbbb", "2026-12-14T12:00:00.000Z"));
    await writeRun("20261214-120000-cccc", manifest("20261214-120000-cccc", "2026-12-14T12:00:00.000Z"));
    await writeRun("20261214-130000-dddd", undefined); // no manifest (run in progress)
    await writeRun("20261214-140000-eeee", "{not json");
    await writeRun("20261214-150000-ffff", { schemaVersion: 99 });
    await writeRun(".hidden", manifest(".hidden", "2026-12-14T16:00:00.000Z"));
    await writeFile(join(root, ".eyeshine", "runs", "stray.txt"), "x");
    expect((await listRuns(root, ".eyeshine")).map((r) => r.id)).toEqual([
      "20261214-120000-cccc",
      "20261214-120000-bbbb",
      "20261214-100000-aaaa",
    ]);
  });
});

describe("loadRun", () => {
  it("loads a run by id and rejects unknown or unsafe ids", async () => {
    await writeRun("20261214-100000-aaaa", manifest("20261214-100000-aaaa", "2026-12-14T10:00:00.000Z"));
    expect((await loadRun(root, ".eyeshine", "20261214-100000-aaaa"))?.run.id).toBe("20261214-100000-aaaa");
    expect(await loadRun(root, ".eyeshine", "20261214-999999-zzzz")).toBeNull();
    expect(await loadRun(root, ".eyeshine", "../.eyeshine/runs/20261214-100000-aaaa")).toBeNull();
    await writeRun("20261214-130000-dddd", undefined);
    expect(await loadRun(root, ".eyeshine", "20261214-130000-dddd")).toBeNull();
    await writeRun("20261214-150000-ffff", { schemaVersion: 99 });
    await expect(loadRun(root, ".eyeshine", "20261214-150000-ffff")).rejects.toThrow();
  });
});
