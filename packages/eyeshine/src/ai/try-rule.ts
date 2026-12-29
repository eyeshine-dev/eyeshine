// Tries an AI region's rule against a run's screenshots before saving it (review UI region editor), with the same
// crop, prompt, model and verdict cache the runner uses for AI regions (see reviewer.ts), so the answer is the one the
// next run will get for the same rule and evidence (and comes from the cache when `ai.cache` is on).
import { resolveRegions } from "../core/regions";
import type { AiVerdict } from "../core/schema/ai";
import type { CssRect } from "../core/schema/regions";
import { compare } from "../engine/compare";
import { renderDiff } from "../engine/diff-image";
import type { Rect, RgbaImage } from "../engine/types";
import type { VerdictCache } from "./cache";
import { areaKey, cropEvidence } from "./evidence";
import { accepts, judge } from "./judge";
import { regionPrompt, systemPrompt } from "./prompts";
import type { VisionModel } from "./types";

/** Outcome of a try. */
export type TryOutcome = "no-change" | "accepted" | "rejected" | "unsure" | "error";

export interface TryRuleInput {
  baseline: RgbaImage;
  actual: RgbaImage;
  /** Device pixel ratio of the screenshots (CSS px → image px). */
  dpr: number;
  /** The AI region being tried, in CSS pixels. */
  rule: { name?: string; rect: CssRect; padding?: number; prompt: string };
  /** `comparison` section of the resolved configuration. */
  comparison: { threshold: number; includeAA: boolean; maxDiffRatio: number; clusterMergeDistance: number };
  model: VisionModel;
  cache?: VerdictCache | null;
  /** `ai.language` (system prompt language). */
  language: string;
  /** `ai.minConfidence`. */
  minConfidence: number;
}

export interface TryRuleResult {
  outcome: TryOutcome;
  /** One user-facing sentence (see tryAiRule). */
  message: string;
  /** Differing pixels inside the region (0 when not compared). */
  diffPixels: number;
  /** The region in image pixels (padding, dpr and clipping applied); null when not resolved. */
  rect: Rect | null;
  /** The request sent to the model (only when the model was asked). */
  prompt?: string;
  /** The verdict (only when the model was asked). */
  verdict?: AiVerdict;
}

/** The error returned when baseline and capture differ in size (the model is not asked). */
function sizeMismatch(baseline: RgbaImage, actual: RgbaImage): TryRuleResult {
  return {
    outcome: "error",
    message:
      `The baseline (${baseline.width}x${baseline.height}) and the capture (${actual.width}x${actual.height}) ` +
      "differ in size: AI regions are not judged.",
    diffPixels: 0,
    rect: null,
  };
}

/**
 * Tries one AI region rule.
 * 1. Different baseline/actual sizes → `{ outcome: "error", message: "The baseline (<w>x<h>) and the capture (<w>x<h>)
 *    differ in size: AI regions are not judged.", diffPixels: 0, rect: null }` (model not asked).
 * 2. resolveRegions({ rules: [{ type: "ai", ...name?, rect, ...padding?, prompt }], dpr, imageWidth, imageHeight,
 *    selectorRects: {} }); when results[0].rect is null → `{ outcome: "error", message: "The region is outside the
 *    capture.", diffPixels: 0, rect: null }`.
 * 3. cmp = compare(baseline, actual, resolved.engine, comparison); region = cmp.regions[0]. When the region has no
 *    differing pixel (`!region.needsAi`) → `{ outcome: "no-change", message: "No pixel changed inside this region: it
 *    passes without asking the AI.", diffPixels: region.diffPixels, rect }`.
 * 4. label = `"<name>"` (with the double quotes) when the rule has a name, else `#0`; prompt = regionPrompt({ label,
 *    rule: rule.prompt }); evidence = cropEvidence({ baseline, actual, diff: renderDiff(actual, cmp.mask) }, rect,
 *    `Region <label>`); judgement = judge({ model, cache }, { kind: "region", target: { type: "region", index: 0 },
 *    system: systemPrompt(language), prompt, evidence }).
 * 5. Result `{ outcome, message, diffPixels: region.diffPixels, rect, prompt, verdict: judgement.verdict }` where, with
 *    answer = judgement.answer and c = answer.confidence.toFixed(2), m = minConfidence.toFixed(2):
 *    - answer null → "error", message = verdict.explanation
 *    - accepts(answer, minConfidence) → "accepted", `AI accepts the change (confidence <c>): <explanation>`
 *    - answer.equivalent false → "rejected", `AI rejects the change (confidence <c>): <explanation>`
 *    - else → "unsure", `AI is not confident enough (<c> < <m>): <explanation>`
 */
export async function tryAiRule(input: TryRuleInput): Promise<TryRuleResult> {
  const { baseline, actual, rule, comparison, model, cache, language, minConfidence } = input;

  // 1. AI regions are only judged when both screenshots have the same size.
  if (baseline.width !== actual.width || baseline.height !== actual.height) {
    return sizeMismatch(baseline, actual);
  }

  // 2. Resolve the rule to image pixels, exactly like the runner does.
  const resolved = resolveRegions({
    rules: [
      {
        type: "ai" as const,
        rect: rule.rect,
        prompt: rule.prompt,
        ...(rule.name !== undefined ? { name: rule.name } : {}),
        ...(rule.padding !== undefined ? { padding: rule.padding } : {}),
      },
    ],
    dpr: input.dpr,
    imageWidth: actual.width,
    imageHeight: actual.height,
    selectorRects: {},
  });
  const rect = resolved.results[0]?.rect ?? null;
  if (rect === null) {
    return { outcome: "error", message: "The region is outside the capture.", diffPixels: 0, rect: null };
  }

  // 3. Deterministic comparison: the model is only asked when pixels changed inside the region.
  const cmp = compare(baseline, actual, resolved.engine, comparison);
  if (cmp.mask === null) {
    return sizeMismatch(baseline, actual);
  }
  const region = cmp.regions[0];
  if (region === undefined || !region.needsAi) {
    return {
      outcome: "no-change",
      message: "No pixel changed inside this region: it passes without asking the AI.",
      diffPixels: region?.diffPixels ?? 0,
      rect,
    };
  }

  // 4. Ask the model with the runner's prompt, crop and verdict cache.
  const label = rule.name !== undefined ? `"${rule.name}"` : "#0";
  const prompt = regionPrompt({ label, rule: rule.prompt });
  const evidence = cropEvidence(
    { baseline, actual, diff: renderDiff(actual, cmp.mask) },
    rect,
    `Region ${label}`,
  );
  const judgement = await judge(
    { model, cache: cache ?? null },
    {
      kind: "region",
      target: { type: "region", index: 0 },
      system: systemPrompt(language),
      prompt,
      evidence,
      evidenceKey: areaKey({ baseline, actual }, rect),
    },
  );

  // 5. Classify the answer.
  const answer = judgement.answer;
  const asked = { diffPixels: region.diffPixels, rect, prompt, verdict: judgement.verdict };
  if (answer === null) {
    return { outcome: "error", message: judgement.verdict.explanation, ...asked };
  }
  const confidence = answer.confidence.toFixed(2);
  if (accepts(answer, minConfidence)) {
    return {
      outcome: "accepted",
      message: `AI accepts the change (confidence ${confidence}): ${answer.explanation}`,
      ...asked,
    };
  }
  if (!answer.equivalent) {
    return {
      outcome: "rejected",
      message: `AI rejects the change (confidence ${confidence}): ${answer.explanation}`,
      ...asked,
    };
  }
  return {
    outcome: "unsure",
    message: `AI is not confident enough (${confidence} < ${minConfidence.toFixed(2)}): ${answer.explanation}`,
    ...asked,
  };
}
