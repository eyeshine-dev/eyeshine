// Batch review decisions on a finalised run, shared by the CLI (`eyeshine approve|reject|update`) and the review UI.
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeReport } from "../report/html";
import { writeBaseline } from "./baselines";
import { baseCheckId } from "./naming";
import { applyDecision, makeDecision, type ReviewAction, recordDecisions } from "./review";
import type { ResolvedConfig } from "./schema/config";
import type { RunManifest } from "./schema/manifest";

export interface ReviewActionsInput {
  rootDir: string;
  config: ResolvedConfig;
  /** Absolute directory of the run (contains manifest.json and the artifacts). */
  runDir: string;
  manifest: RunManifest;
  action: ReviewAction;
  checkIds: readonly string[];
  /** Person deciding. */
  by: string;
  reason?: string;
  /** ISO-8601 time of the decisions; default now. */
  at?: string;
}

export interface ReviewActionsResult {
  manifest: RunManifest;
  /** One line per decided check: `<action>: <id>`, or `update: <id> → <baseline relative path>`. */
  lines: string[];
}

/**
 * Applies one action to several checks of a run.
 *
 * 1. Validates everything before writing anything: `checkIds` is deduplicated (first occurrence kept); empty →
 *    `TypeError("No checks to decide")`; an unknown id → `Error('No check "<id>" in run <runId>')`; `makeDecision`
 *    errors (status not allowed, missing name, missing capture) propagate. Decisions are created with
 *    `makeDecision(check, { action, by, reason?, at? })` (reason/at only when given).
 * 2. For each check in order: action "update" → reads the PNG at `join(runDir, check.artifacts.actual)` and writes it
 *    with `writeBaseline(rootDir, config.baselinesDir, check.fingerprint, baseCheckId(check), png)`, line
 *    `update: <id> → <location.relativePath>`; other actions → line `<action>: <id>`. Then
 *    `manifest = applyDecision(manifest, id, decision)`.
 * 3. `recordDecisions(rootDir, config.outputDir, [{ checkId, decision }...])` once, in order.
 * 4. Writes `join(runDir, "manifest.json")` atomically (JSON with 2-space indentation to `manifest.json.tmp`, then
 *    rename) and rewrites the report with `writeReport(runDir, manifest)`.
 * @returns the updated manifest and the lines.
 */
export async function applyReviewActions(input: ReviewActionsInput): Promise<ReviewActionsResult> {
  const ids = [...new Set(input.checkIds)];
  if (ids.length === 0) throw new TypeError("No checks to decide");

  // Validate every decision before writing anything.
  let manifest = input.manifest;
  const entries = ids.map((id) => {
    const check = input.manifest.checks.find((c) => c.id === id);
    if (check === undefined) {
      const variants = input.manifest.checks.filter((c) => baseCheckId(c) === id).map((c) => c.id);
      const hint = variants.length > 0 ? `. It ran in several projects: ${variants.join(", ")}` : "";
      throw new Error(`No check "${id}" in run ${input.manifest.run.id}${hint}`);
    }
    const decision = makeDecision(check, {
      action: input.action,
      by: input.by,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.at !== undefined ? { at: input.at } : {}),
    });
    return { check, decision };
  });

  const lines: string[] = [];
  for (const { check, decision } of entries) {
    if (input.action === "update" && check.artifacts.actual !== undefined) {
      const png = new Uint8Array(await readFile(join(input.runDir, check.artifacts.actual)));
      const location = await writeBaseline(
        input.rootDir,
        input.config.baselinesDir,
        check.fingerprint,
        baseCheckId(check),
        png,
      );
      lines.push(`update: ${check.id} → ${location.relativePath}`);
    } else {
      lines.push(`${input.action}: ${check.id}`);
    }
    manifest = applyDecision(manifest, check.id, decision);
  }

  await recordDecisions(
    input.rootDir,
    input.config.outputDir,
    entries.map(({ check, decision }) => ({ checkId: check.id, decision })),
  );

  const file = join(input.runDir, "manifest.json");
  await writeFile(`${file}.tmp`, JSON.stringify(manifest, null, 2));
  await rename(`${file}.tmp`, file);

  await writeReport(input.runDir, manifest);

  return { manifest, lines };
}
