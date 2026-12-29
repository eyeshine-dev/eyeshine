// Read-only MCP tools over the run store. There are deliberately no decision tools: approving, rejecting or updating
// baselines stays with people (DECISIONS.md D-020).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { warningsOf } from "../core/messages";
import { baseCheckId } from "../core/naming";
import { runPaths } from "../core/run-store";
import type { CheckResult, RunManifest } from "../core/schema/manifest";
import { listRuns, loadRun } from "../ui/runs";
import { resolveInside } from "../ui/sandbox";

export type McpContent =
  { type: "text"; text: string } | { type: "image"; data: string; mimeType: "image/png" };

export interface McpToolResult {
  content: McpContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: true; openWorldHint: false };
}

export interface ToolContext {
  rootDir: string;
  outputDir: string;
  /** Regions sidecar directory (config.regionsDir), used in suggestions. */
  regionsDir: string;
}

/** Thrown for a tool name that does not exist (the server maps it to JSON-RPC -32602). */
export class UnknownToolError extends Error {
  constructor(readonly tool: string) {
    super(`Unknown tool: ${tool}`);
    this.name = "UnknownToolError";
  }
}

const runId = z.string().min(1).max(200).describe("Run id, as returned by list_runs");
const checkId = z.string().min(1).max(500).describe("Check id, as returned by get_run");

export const TOOL_SCHEMAS = {
  list_runs: z.object({ limit: z.number().int().min(1).max(100).default(10) }).strict(),
  get_run: z.object({ runId }).strict(),
  get_check: z.object({ runId, checkId }).strict(),
  get_check_images: z
    .object({
      runId,
      checkId,
      kinds: z
        .array(z.enum(["baseline", "actual", "diff"]))
        .min(1)
        .optional(),
    })
    .strict(),
  suggest_regions: z.object({ runId, checkId }).strict(),
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;

const DESCRIPTIONS: Record<ToolName, [string, string]> = {
  list_runs: ["List runs", "Finalised visual-test runs, newest first, with their status counts."],
  get_run: ["Get a run", "Summary of a run and every check that did not pass, with its message."],
  get_check: ["Get a check", "Status, message, region results, AI verdicts and review state of one check."],
  get_check_images: ["Get check images", "Baseline, actual and diff PNG images of one check."],
  suggest_regions: [
    "Suggest regions",
    "Region rules (AI regions) covering the changed areas of a check, as a regions sidecar file to review and save.",
  ],
};

export const TOOLS: McpToolDefinition[] = (Object.keys(TOOL_SCHEMAS) as ToolName[]).map((name) => ({
  name,
  title: DESCRIPTIONS[name][0],
  description: DESCRIPTIONS[name][1],
  inputSchema: z.toJSONSchema(TOOL_SCHEMAS[name], { io: "input" }) as Record<string, unknown>,
  annotations: { readOnlyHint: true, openWorldHint: false },
}));

/**
 * Runs a tool. Text formats (lines joined with "\n"):
 *
 * - `summaryLine(s)` = `<total> checks, <passed> passed, <failed> failed, <aiRejected> ai-rejected, <aiRescued>
 *   ai-rescued (<pendingReview> pending review), <new> new, <error> error`; `, <n> rejected` follows "pending review"
 *   when a person rejected some
 * - unknown `name` → throw `new UnknownToolError(name)`.
 * - `args` (undefined → {}) is parsed with TOOL_SCHEMAS[name]; on failure → `{ isError: true, content: [text
 *   "Invalid arguments for <name>: <issues>"] }` with issues = each zod issue as `<path joined with "." or "(root)">:
 *   <message>`, joined with "; ".
 * - any error thrown while running the tool → `{ isError: true, content: [text "Error: <message>"] }`.
 * - unknown run → isError text `Unknown run "<runId>"`; unknown check → isError text
 *   `Unknown check "<checkId>" in run <runId>`.
 *
 * list_runs: runs = listRuns(...).slice(0, limit). Text: "No finalised runs." or one line per run
 *   `<id> (<runner>, <startedAt>): <summaryLine>`. structuredContent `{ runs }`.
 * get_run: text first line `Run <id> (<runner>, <startedAt>): <summaryLine>`, then for each check whose status is not
 *   "passed", in manifest order: `- <status> <id>` + `: <message>` when it has one + ` [pending review]` when it is
 *   AI-rescued, requires review and has no decision. structuredContent `{ run: manifest.run, summary, checks }` with
 *   checks = every check as `{ id, status, message? (only when present), pendingReview: boolean }`.
 *   Then one line `- warning <id>: <warning>` per warning of any check.
 * get_check: text lines `Check <id> — <status>`; `Message: <message>` when present; `Warning: <warning>` each; per region
 *   `Region <name, else selector, else "#<index>"> (<type>): <"passed" | "failed">, <diffPixels> px`; for each AI
 *   verdict `AI <kind>: <"error — <error>" | "equivalent" | "different">` + ` (<confidence with 2 decimals>)` when
 *   confidence is defined + ` — <explanation>`; when review.required: `Review: pending` or
 *   `Review: <action> by <by>`. structuredContent `{ check }`.
 * get_check_images: kinds default ["baseline", "actual", "diff"]; for each kind in that order whose artifact path
 *   exists on the check: file = resolveInside(join(runPaths(rootDir, outputDir).runs, runId), path); skip when null or
 *   unreadable; else push text `Baseline:` / `Actual:` / `Diff:` then `{ type: "image", data: <base64>, mimeType:
 *   "image/png" }`. No image → isError text `No images for "<checkId>"`.
 * suggest_regions: dpr = check.image?.dpr ?? 1; one suggestion per cluster i (0-based):
 *   `{ type: "ai", name: "area-<i+1>", rect, prompt: "Describe the content that may change here and what must stay the same." }`
 *   with rect in CSS pixels: x0 = floor(x / dpr), y0 = floor(y / dpr), width = ceil((x + width) / dpr) - x0,
 *   height = ceil((y + height) / dpr) - y0. file = `{ version: 1, checkId, regions: suggestions }`.
 *   Text: no cluster → `No changed areas in "<checkId>"; nothing to suggest.`; else
 *   `Suggested regions for <regionsDir>/<checkId>.json (review the prompts before using them):` + "\n" +
 *   JSON.stringify(file, null, 2). structuredContent `{ file }`.
 */
export async function callTool(ctx: ToolContext, name: string, args: unknown): Promise<McpToolResult> {
  if (!Object.hasOwn(TOOL_SCHEMAS, name)) throw new UnknownToolError(name);
  const toolName = name as ToolName;
  const parsed = TOOL_SCHEMAS[toolName].safeParse(args ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.length ? issue.path.join(".") : "(root)"}: ${issue.message}`)
      .join("; ");
    return errorResult(`Invalid arguments for ${toolName}: ${issues}`);
  }
  try {
    switch (toolName) {
      case "list_runs": {
        const { limit } = parsed.data as z.infer<(typeof TOOL_SCHEMAS)["list_runs"]>;
        const runs = (await listRuns(ctx.rootDir, ctx.outputDir)).slice(0, limit);
        if (runs.length === 0) return textResult("No finalised runs.", { runs });
        const lines = runs.map(
          (run) => `${run.id} (${run.runner}, ${run.startedAt}): ${summaryLine(run.summary)}`,
        );
        return textResult(lines.join("\n"), { runs });
      }
      case "get_run": {
        const { runId } = parsed.data as z.infer<(typeof TOOL_SCHEMAS)["get_run"]>;
        const manifest = await loadRun(ctx.rootDir, ctx.outputDir, runId);
        if (manifest === null) return errorResult(`Unknown run "${runId}"`);
        const lines = [
          `Run ${manifest.run.id} (${manifest.run.runner}, ${manifest.run.startedAt}): ${summaryLine(manifest.summary)}`,
        ];
        for (const check of manifest.checks) {
          if (check.status === "passed") continue;
          let line = `- ${check.status} ${check.id}`;
          if (check.message !== undefined) line += `: ${check.message}`;
          if (isPending(check)) line += " [pending review]";
          lines.push(line);
        }
        for (const { id, warning } of warningsOf(manifest)) lines.push(`- warning ${id}: ${warning}`);
        const checks = manifest.checks.map((check) => ({
          id: check.id,
          status: check.status,
          ...(check.message !== undefined ? { message: check.message } : {}),
          pendingReview: isPending(check),
        }));
        return textResult(lines.join("\n"), {
          run: manifest.run,
          summary: manifest.summary,
          checks,
        });
      }
      case "get_check": {
        const { runId, checkId } = parsed.data as z.infer<(typeof TOOL_SCHEMAS)["get_check"]>;
        const manifest = await loadRun(ctx.rootDir, ctx.outputDir, runId);
        if (manifest === null) return errorResult(`Unknown run "${runId}"`);
        const check = manifest.checks.find((c) => c.id === checkId);
        if (check === undefined) return errorResult(`Unknown check "${checkId}" in run ${runId}`);
        const lines = [`Check ${check.id} — ${check.status}`];
        if (check.message !== undefined) lines.push(`Message: ${check.message}`);
        for (const warning of check.warnings ?? []) lines.push(`Warning: ${warning}`);
        for (const region of check.regions) {
          const label = region.name ?? region.selector ?? `#${region.index}`;
          lines.push(
            `Region ${label} (${region.type}): ${region.passed ? "passed" : "failed"}, ${region.diffPixels} px`,
          );
        }
        for (const verdict of check.ai?.verdicts ?? []) {
          const outcome = verdict.error
            ? `error — ${verdict.error}`
            : verdict.equivalent === true
              ? "equivalent"
              : "different";
          const confidence = verdict.confidence !== undefined ? ` (${verdict.confidence.toFixed(2)})` : "";
          lines.push(`AI ${verdict.kind}: ${outcome}${confidence} — ${verdict.explanation}`);
        }
        if (check.review?.required === true) {
          const decision = check.review.decision;
          lines.push(decision ? `Review: ${decision.action} by ${decision.by}` : "Review: pending");
        }
        return textResult(lines.join("\n"), { check });
      }
      case "get_check_images": {
        const { runId, checkId, kinds } = parsed.data as z.infer<(typeof TOOL_SCHEMAS)["get_check_images"]>;
        const manifest = await loadRun(ctx.rootDir, ctx.outputDir, runId);
        if (manifest === null) return errorResult(`Unknown run "${runId}"`);
        const check = manifest.checks.find((c) => c.id === checkId);
        if (check === undefined) return errorResult(`Unknown check "${checkId}" in run ${runId}`);
        const runDir = join(runPaths(ctx.rootDir, ctx.outputDir).runs, runId);
        const requested = new Set<string>(kinds ?? ["baseline", "actual", "diff"]);
        const content: McpContent[] = [];
        for (const kind of ["baseline", "actual", "diff"] as const) {
          if (!requested.has(kind)) continue;
          const path = check.artifacts[kind];
          if (path === undefined) continue;
          const file = resolveInside(runDir, path);
          if (file === null) continue;
          let data: string;
          try {
            data = (await readFile(file)).toString("base64");
          } catch {
            continue;
          }
          const label = kind === "baseline" ? "Baseline:" : kind === "actual" ? "Actual:" : "Diff:";
          content.push({ type: "text", text: label });
          content.push({ type: "image", data, mimeType: "image/png" });
        }
        if (content.length === 0) return errorResult(`No images for "${checkId}"`);
        return { content };
      }
      case "suggest_regions": {
        const { runId, checkId } = parsed.data as z.infer<(typeof TOOL_SCHEMAS)["suggest_regions"]>;
        const manifest = await loadRun(ctx.rootDir, ctx.outputDir, runId);
        if (manifest === null) return errorResult(`Unknown run "${runId}"`);
        const check = manifest.checks.find((c) => c.id === checkId);
        if (check === undefined) return errorResult(`Unknown check "${checkId}" in run ${runId}`);
        const dpr = check.image?.dpr ?? 1;
        const prompt = "Describe the content that may change here and what must stay the same.";
        const regions = check.clusters.map((cluster, index) => {
          const { x, y, width, height } = cluster.rect;
          const x0 = Math.floor(x / dpr);
          const y0 = Math.floor(y / dpr);
          return {
            type: "ai",
            name: `area-${index + 1}`,
            rect: {
              x: x0,
              y: y0,
              width: Math.ceil((x + width) / dpr) - x0,
              height: Math.ceil((y + height) / dpr) - y0,
            },
            prompt,
          };
        });
        const file = { version: 1, checkId: baseCheckId(check), regions };
        if (regions.length === 0) {
          return textResult(`No changed areas in "${checkId}"; nothing to suggest.`, { file });
        }
        return textResult(
          `Suggested regions for ${ctx.regionsDir}/${file.checkId}.json (review the prompts before using them):\n${JSON.stringify(file, null, 2)}`,
          { file },
        );
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return errorResult(`Error: ${message}`);
  }
}

const textResult = (text: string, structuredContent?: Record<string, unknown>): McpToolResult => ({
  content: [{ type: "text", text }],
  ...(structuredContent ? { structuredContent } : {}),
});

const errorResult = (text: string): McpToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});

const summaryLine = (summary: RunManifest["summary"]): string =>
  `${summary.total} checks, ${summary.passed} passed, ${summary.failed} failed, ${summary.aiRejected} ai-rejected, ${summary.aiRescued} ai-rescued (${summary.pendingReview} pending review${summary.rejected ? `, ${summary.rejected} rejected` : ""}), ${summary.new} new, ${summary.error} error`;

const isPending = (check: CheckResult): boolean =>
  check.status === "ai-rescued" && check.review?.required === true && check.review?.decision === undefined;
