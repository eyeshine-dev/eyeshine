// `eyeshine eval`: measures how a vision model judges labelled screenshot pairs through the real AI pipeline
// (same prompts, evidence and policies as runCheck), so results predict production behaviour.
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { describeFailure } from "../core/check";
import { evidenceHashOf } from "../core/evidence";
import { sha256Hex } from "../core/hash";
import { applyOutcomes, resolveRegions } from "../core/regions";
import type { AiVerdict } from "../core/schema/ai";
import type { AiConfig, ResolvedConfig } from "../core/schema/config";
import { RegionRuleSchema } from "../core/schema/regions";
import { compare } from "../engine/compare";
import { renderDiff } from "../engine/diff-image";
import { decodePng } from "../engine/image";
import type { EvalCase, EvalOutcome } from "./eval";
import { createAiReviewer } from "./reviewer";
import type { VisionModel } from "./types";

export const EvalCaseSchema = z.object({
  id: z.string().min(1),
  description: z.string().optional(),
  /** PNG paths, relative to the dataset file. */
  baseline: z.string().min(1),
  actual: z.string().min(1),
  /** Region rules with `rect` targets in image pixels (selectors are not supported). */
  regions: z.array(RegionRuleSchema).default([]),
  /** Which verdict is scored: the rescue of the whole comparison, or the AI region with this name. */
  judge: z.union([z.literal("rescue"), z.object({ region: z.string().min(1) })]),
  /** Ground truth: should the AI accept the difference? */
  expected: z.enum(["equivalent", "different"]),
});
export type EvalDatasetCase = z.output<typeof EvalCaseSchema>;

export const EvalDatasetSchema = z.object({
  $schema: z.string().optional(),
  version: z.literal(1),
  description: z.string().optional(),
  cases: z.array(EvalCaseSchema).min(1),
});
export type EvalDataset = z.output<typeof EvalDatasetSchema>;

/** Reads and validates a dataset file. Rejects selector regions. */
export async function loadEvalDataset(file: string): Promise<EvalDataset> {
  const dataset = EvalDatasetSchema.parse(JSON.parse(await readFile(file, "utf8")));
  for (const c of dataset.cases) {
    if (c.regions.some((r) => r.selector !== undefined)) {
      throw new TypeError(`Eval case "${c.id}": regions must use rect targets, not selectors`);
    }
  }
  return dataset;
}

export interface RunEvalOptions {
  model: VisionModel;
  /** AI settings (language, minConfidence, maxConcurrency, timeoutMs). Rescue and explanations are forced. */
  ai: AiConfig;
  comparison: ResolvedConfig["comparison"];
  /** Repetitions of every case (stability measurement). Default 1. */
  runs?: number;
  /** Called after every case run. */
  onOutcome?: (outcome: EvalOutcome, evalCase: EvalDatasetCase, verdict: AiVerdict | null) => void;
}

/** Case list in the shape expected by scoreEval. */
export function evalCases(dataset: EvalDataset): EvalCase[] {
  return dataset.cases.map((c) => ({ id: c.id, expected: c.expected }));
}

/**
 * Runs every case `runs` times through the AI reviewer (rescue policy forced to `pass`, explanations off, no cache) and
 * returns one outcome per run. A case whose verdict could not be produced (model failure, deterministic pass, region
 * judged before the rescue) yields `answer: null` with the reason in `error`.
 */
export async function runEval(
  dataset: EvalDataset,
  datasetFile: string,
  options: RunEvalOptions,
): Promise<EvalOutcome[]> {
  const baseDir = dirname(resolve(datasetFile));
  const runs = options.runs ?? 1;
  const label = `${options.model.provider}/${options.model.model}`;
  const reviewer = createAiReviewer({
    ai: { ...options.ai, rescue: "pass", explain: false, cache: false },
    model: options.model,
    cache: null,
  });
  const outcomes: EvalOutcome[] = [];

  for (const evalCase of dataset.cases) {
    const baselinePng = new Uint8Array(await readFile(resolve(baseDir, evalCase.baseline)));
    const actualPng = new Uint8Array(await readFile(resolve(baseDir, evalCase.actual)));
    const baseline = decodePng(baselinePng);
    const actual = decodePng(actualPng);
    const resolved = resolveRegions({
      rules: evalCase.regions,
      dpr: 1,
      imageWidth: actual.width,
      imageHeight: actual.height,
      selectorRects: {},
    });
    const cmp = compare(baseline, actual, resolved.engine, options.comparison);
    const regions = applyOutcomes(resolved.results, cmp.regions);

    for (let run = 0; run < runs; run++) {
      let verdict: AiVerdict | null = null;
      let error: string | undefined;
      if (cmp.status === "identical" || cmp.status === "equivalent") {
        error = `nothing to judge: the comparison is ${cmp.status}`;
      } else {
        const review = await reviewer({
          checkId: evalCase.id,
          baseline,
          actual,
          diff: cmp.mask ? renderDiff(actual, cmp.mask) : null,
          comparison: cmp,
          regions,
          regionRules: resolved.rules,
          reasons:
            cmp.status === "needs-ai"
              ? ""
              : describeFailure(cmp, regions, options.comparison.maxDiffRatio, baseline, {
                  aiRegions: false,
                }),
          decided: false,
          evidenceHash: evidenceHashOf({
            baselineHash: sha256Hex(baselinePng),
            actualPng,
            actual,
            comparison: cmp,
          }),
        });
        if (evalCase.judge === "rescue") {
          verdict = review.verdicts.find((v) => v.kind === "rescue") ?? null;
          if (!verdict) error = `no rescue verdict (check ${review.status}: ${review.message})`;
        } else {
          const name = evalCase.judge.region;
          const region = review.regions.find((r) => r.type === "ai" && r.name === name);
          verdict =
            region?.verdictIndex !== undefined ? (review.verdicts[region.verdictIndex] ?? null) : null;
          if (!verdict) error = `no verdict for AI region "${name}"`;
        }
      }
      if (verdict?.error) error = verdict.error;
      const answered = verdict && !verdict.error && verdict.equivalent !== undefined;
      const outcome: EvalOutcome = {
        caseId: evalCase.id,
        model: label,
        answer: answered
          ? { equivalent: verdict?.equivalent ?? false, confidence: verdict?.confidence ?? 0 }
          : null,
        latencyMs: verdict?.latencyMs ?? 0,
        ...(error ? { error } : {}),
      };
      outcomes.push(outcome);
      options.onOutcome?.(outcome, evalCase, verdict);
    }
  }
  return outcomes;
}

/**
 * Cases whose decision (accepted or not, or no answer) differed between runs of the same model.
 * @returns the ids of the unstable cases, in dataset order.
 */
export function unstableCases(outcomes: readonly EvalOutcome[], minConfidence: number): string[] {
  const decisions = new Map<string, Set<string>>();
  for (const o of outcomes) {
    const key = `${o.model}\u0000${o.caseId}`;
    const decision =
      o.answer === null
        ? "none"
        : o.answer.equivalent && o.answer.confidence >= minConfidence
          ? "accept"
          : "reject";
    const set = decisions.get(key) ?? new Set<string>();
    set.add(decision);
    decisions.set(key, set);
  }
  const unstable: string[] = [];
  for (const [key, set] of decisions) {
    const caseId = key.split("\u0000")[1] ?? key;
    if (set.size > 1 && !unstable.includes(caseId)) unstable.push(caseId);
  }
  return unstable;
}
