import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { beginRun, finalizeRun, writeCheck } from "../core/run-store";
import type { CheckResult } from "../core/schema/manifest";
import { RegionsFileSchema } from "../core/schema/regions";
import { createImage, encodePng } from "../engine/image";
import { callTool, type McpToolResult, TOOLS, UnknownToolError } from "./tools";

let root: string;
const RUN = "20261214-110000-cccc";
const ctx = () => ({ rootDir: root, outputDir: ".eyeshine", regionsDir: "eyeshine/regions" });

const rescued: CheckResult = {
  id: "home--page",
  name: "page",
  test: { title: "page", titlePath: ["home", "page"] },
  fingerprint: "fp",
  status: "ai-rescued",
  message: "AI rescued (0.90): anti-aliasing",
  baseline: { source: "exact" },
  artifacts: { baseline: "checks/home--page/baseline.png", actual: "checks/home--page/actual.png" },
  regions: [
    {
      index: 0,
      name: "clock",
      type: "ai",
      rect: { x: 0, y: 0, width: 10, height: 10 },
      diffPixels: 12,
      diffRatio: 0.1,
      passed: true,
      verdictIndex: 0,
    },
  ],
  clusters: [],
  ai: {
    verdicts: [
      {
        kind: "region",
        equivalent: true,
        confidence: 0.97,
        explanation: "Time changed",
        provider: "p",
        model: "m",
        cacheKey: "k",
        cached: false,
      },
      {
        kind: "rescue",
        explanation: "AI request failed",
        error: "HTTP 503",
        provider: "p",
        model: "m",
        cacheKey: "k2",
        cached: false,
      },
    ],
  },
  review: { required: true, evidenceHash: "h" },
  durationMs: 1,
};
const failed: CheckResult = {
  id: "menu--page",
  name: "page",
  test: { title: "page", titlePath: ["menu", "page"] },
  fingerprint: "fp",
  status: "failed",
  message: "Screenshot does not match",
  baseline: { source: "exact" },
  artifacts: { actual: "checks/menu--page/actual.png", diff: "../../../secret.png" },
  image: { width: 200, height: 100, dpr: 2 },
  regions: [
    { index: 3, selector: ".ad", type: "ignore", rect: null, diffPixels: 0, diffRatio: 0, passed: true },
  ],
  clusters: [
    { rect: { x: 11, y: 21, width: 30, height: 9 }, pixelCount: 50 },
    { rect: { x: 100, y: 0, width: 4, height: 4 }, pixelCount: 3 },
  ],
  durationMs: 1,
};
const passed: CheckResult = {
  ...failed,
  id: "book--form",
  status: "passed",
  message: undefined,
  clusters: [],
  artifacts: {},
} as CheckResult;
delete (passed as { message?: string }).message;
delete (passed as { image?: unknown }).image;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-mcp-"));
  await beginRun(root, ".eyeshine", { id: RUN, runner: "playwright", startedAt: "2026-12-14T11:00:00.000Z" });
  for (const c of [rescued, failed, passed]) {
    await writeCheck(root, ".eyeshine", c);
    await mkdir(join(root, ".eyeshine/current/checks", c.id), { recursive: true });
  }
  await writeFile(
    join(root, ".eyeshine/current/checks/home--page/baseline.png"),
    encodePng(createImage(2, 2)),
  );
  await writeFile(join(root, ".eyeshine/current/checks/home--page/actual.png"), encodePng(createImage(2, 2)));
  await writeFile(join(root, "secret.png"), encodePng(createImage(1, 1)));
  await finalizeRun(root, ".eyeshine", { toolVersion: "0.0.0" });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const text = (r: McpToolResult) =>
  r.content
    .filter((c) => c.type === "text")
    .map((c) => (c as { text: string }).text)
    .join("\n");

describe("TOOLS", () => {
  it("declares read-only tools with JSON schemas", () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      "list_runs",
      "get_run",
      "get_check",
      "get_check_images",
      "suggest_regions",
    ]);
    for (const tool of TOOLS) {
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.inputSchema.type).toBe("object");
    }
    expect(TOOLS.some((t) => /approve|reject|update/.test(t.name))).toBe(false);
  });
});

describe("callTool", () => {
  it("lists runs", async () => {
    const r = await callTool(ctx(), "list_runs", undefined);
    expect(text(r)).toBe(
      `${RUN} (playwright, 2026-12-14T11:00:00.000Z): 3 checks, 1 passed, 1 failed, 0 ai-rejected, 1 ai-rescued (1 pending review), 0 new, 0 error`,
    );
    expect(r.structuredContent?.runs).toHaveLength(1);
  });

  it("summarises a run", async () => {
    const r = await callTool(ctx(), "get_run", { runId: RUN });
    expect(text(r).split("\n")).toEqual([
      `Run ${RUN} (playwright, 2026-12-14T11:00:00.000Z): 3 checks, 1 passed, 1 failed, 0 ai-rejected, 1 ai-rescued (1 pending review), 0 new, 0 error`,
      "- ai-rescued home--page: AI rescued (0.90): anti-aliasing [pending review]",
      "- failed menu--page: Screenshot does not match",
    ]);
    expect(r.structuredContent?.checks).toEqual([
      { id: "book--form", status: "passed", pendingReview: false },
      {
        id: "home--page",
        status: "ai-rescued",
        message: "AI rescued (0.90): anti-aliasing",
        pendingReview: true,
      },
      { id: "menu--page", status: "failed", message: "Screenshot does not match", pendingReview: false },
    ]);
  });

  it("describes a check", async () => {
    const r = await callTool(ctx(), "get_check", { runId: RUN, checkId: "home--page" });
    expect(text(r).split("\n")).toEqual([
      "Check home--page — ai-rescued",
      "Message: AI rescued (0.90): anti-aliasing",
      "Region clock (ai): passed, 12 px",
      "AI region: equivalent (0.97) — Time changed",
      "AI rescue: error — HTTP 503 — AI request failed",
      "Review: pending",
    ]);
    expect(r.structuredContent?.check).toMatchObject({ id: "home--page" });
    expect(text(await callTool(ctx(), "get_check", { runId: RUN, checkId: "menu--page" }))).toContain(
      "Region .ad (ignore): passed, 0 px",
    );
  });

  it("returns images through the sandbox", async () => {
    const r = await callTool(ctx(), "get_check_images", { runId: RUN, checkId: "home--page" });
    expect(r.content.map((c) => (c.type === "text" ? c.text : c.mimeType))).toEqual([
      "Baseline:",
      "image/png",
      "Actual:",
      "image/png",
    ]);
    const image = r.content[1] as { data: string };
    expect(Buffer.from(image.data, "base64").subarray(1, 4).toString()).toBe("PNG");
    const only = await callTool(ctx(), "get_check_images", {
      runId: RUN,
      checkId: "home--page",
      kinds: ["actual"],
    });
    expect(only.content).toHaveLength(2);
    const outside = await callTool(ctx(), "get_check_images", {
      runId: RUN,
      checkId: "menu--page",
      kinds: ["diff"],
    });
    expect(outside).toEqual({
      isError: true,
      content: [{ type: "text", text: 'No images for "menu--page"' }],
    });
  });

  it("suggests AI regions in CSS pixels", async () => {
    const r = await callTool(ctx(), "suggest_regions", { runId: RUN, checkId: "menu--page" });
    const prompt = "Describe the content that may change here and what must stay the same.";
    const file = {
      version: 1,
      checkId: "menu--page",
      regions: [
        { type: "ai", name: "area-1", rect: { x: 5, y: 10, width: 16, height: 5 }, prompt },
        { type: "ai", name: "area-2", rect: { x: 50, y: 0, width: 2, height: 2 }, prompt },
      ],
    };
    expect(r.structuredContent).toEqual({ file });
    expect(RegionsFileSchema.safeParse(file).success).toBe(true);
    expect(text(r)).toBe(
      `Suggested regions for eyeshine/regions/menu--page.json (review the prompts before using them):\n${JSON.stringify(file, null, 2)}`,
    );
    expect(text(await callTool(ctx(), "suggest_regions", { runId: RUN, checkId: "book--form" }))).toBe(
      'No changed areas in "book--form"; nothing to suggest.',
    );
  });

  it("reports bad input as tool errors and unknown tools as protocol errors", async () => {
    expect(await callTool(ctx(), "get_run", { runId: "nope" })).toEqual({
      isError: true,
      content: [{ type: "text", text: 'Unknown run "nope"' }],
    });
    expect(await callTool(ctx(), "get_check", { runId: RUN, checkId: "x" })).toEqual({
      isError: true,
      content: [{ type: "text", text: `Unknown check "x" in run ${RUN}` }],
    });
    const invalid = await callTool(ctx(), "list_runs", { limit: 0 });
    expect(invalid.isError).toBe(true);
    expect(text(invalid)).toMatch(/^Invalid arguments for list_runs: limit: /);
    expect(text(await callTool(ctx(), "get_run", {}))).toMatch(/^Invalid arguments for get_run: runId: /);
    expect(text(await callTool(ctx(), "get_run", { runId: RUN, extra: 1 }))).toMatch(
      /^Invalid arguments for get_run: \(root\): /,
    );
    await expect(callTool(ctx(), "approve", {})).rejects.toThrow(UnknownToolError);
  });
});

describe("warnings", () => {
  it("are listed with the run and with the check", async () => {
    await beginRun(root, ".eyeshine", {
      id: "w1",
      runner: "playwright",
      startedAt: "2026-12-28T11:00:00.000Z",
    });
    await writeCheck(root, ".eyeshine", { ...passed, warnings: ["Selector .x matches no element"] });
    await finalizeRun(root, ".eyeshine", { toolVersion: "0.0.0" });
    const text = (result: McpToolResult) => (result.content[0] as { text: string }).text;
    expect(text(await callTool(ctx(), "get_run", { runId: "w1" }))).toContain(
      "- warning book--form: Selector .x matches no element",
    );
    expect(text(await callTool(ctx(), "get_check", { runId: "w1", checkId: "book--form" }))).toContain(
      "Warning: Selector .x matches no element",
    );
  });
});
