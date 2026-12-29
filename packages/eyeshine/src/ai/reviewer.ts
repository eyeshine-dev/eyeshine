// The AI layer of a check: judges AI regions, rescues deterministic failures by policy and explains changes.
//
// Policy (see DECISIONS.md D-018):
// - AI regions are an explicit opt-in of the test author: an accepted region passes, a rejected one makes the check
//   `ai-rejected` and is never rescued (the author's rule wins over a whole-image opinion).
// - A deterministic failure is rescued only under `rescue: "review" | "pass"` and only with confidence >=
//   `minConfidence`. Under `review` the check is `ai-rescued` and needs human approval (the runner passes unless
//   `review.failOnPending`); under `pass` it passes without review.
// - A person's decision wins: while the differences are the same, the model is not asked about them again.
// - Model failures never change a result: the check keeps its deterministic outcome and records the error.
import { join } from "node:path";
import type { AiReviewer, AiReviewInput, AiReviewOutcome } from "../core/check";
import type { AiVerdict } from "../core/schema/ai";
import type { ResolvedConfig } from "../core/schema/config";
import type { ClusterResult, RegionResult } from "../core/schema/manifest";
import { createVerdictCache, type VerdictCache } from "./cache";
import { areaKey, cropEvidence, overviewEvidence } from "./evidence";
import { accepts, createLimiter, type Judgement, judge, recall } from "./judge";
import { createVisionModel } from "./model";
import { explainPrompt, regionPrompt, rescuePrompt, systemPrompt } from "./prompts";
import type { ContentPart, VisionModel } from "./types";

/** Changed areas shown to the model in a rescue. */
const RESCUE_AREAS = 4;
/** Changed areas explained per failing check. */
const EXPLAIN_AREAS = 5;

export interface AiReviewerOptions {
  /** `ai` section of the resolved configuration. */
  ai: NonNullable<ResolvedConfig["ai"]>;
  model: VisionModel;
  cache?: VerdictCache | null;
  /** Fail the runner while a rescued check waits for review (`review.failOnPending`). Default false. */
  failOnPending?: boolean;
}

function regionLabel(region: RegionResult): string {
  if (region.name) return `"${region.name}"`;
  if (region.selector) return `\`${region.selector}\``;
  return `#${region.index}`;
}

function notConfident(confidence: number, minConfidence: number): string {
  return `AI not confident enough: ${confidence.toFixed(2)} < ${minConfidence.toFixed(2)}`;
}

function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 200 ? `${flat.slice(0, 197)}...` : flat;
}

/** Creates the AiReviewer used by runCheck. One limiter is shared by every check of the process. */
export function createAiReviewer(options: AiReviewerOptions): AiReviewer {
  const { ai, model } = options;
  const limit = createLimiter(ai.maxConcurrency);
  const system = systemPrompt(ai.language);
  const context = { model, cache: options.cache ?? null };
  const ask = (
    kind: AiVerdict["kind"],
    target: AiVerdict["target"],
    prompt: string,
    evidence: ContentPart[],
    evidenceKey: string,
  ) => limit(() => judge(context, { kind, target, system, prompt, evidence, evidenceKey }));

  return async (input: AiReviewInput): Promise<AiReviewOutcome> => {
    const verdicts: AiVerdict[] = [];
    const record = (judgement: Judgement): number => verdicts.push(judgement.verdict) - 1;
    const regions = input.regions.map((region) => ({ ...region }));
    const clusters: ClusterResult[] = input.comparison.clusters.map((c) => ({
      rect: c.rect,
      pixelCount: c.pixelCount,
    }));
    const source = { baseline: input.baseline, actual: input.actual, diff: input.diff };
    const sameSize = input.comparison.status !== "size-mismatch";

    // 1. AI regions with differences.
    const pending = regions.filter((r) => r.type === "ai" && !r.passed && r.rect !== null && sameSize);
    const regionJudgements = await Promise.all(
      pending.map((region) => {
        const rule = input.regionRules[region.index];
        const prompt = regionPrompt({
          label: regionLabel(region),
          rule: rule?.type === "ai" ? rule.prompt : "",
        });
        const rect = region.rect ?? { x: 0, y: 0, width: 1, height: 1 };
        return ask(
          "region",
          { type: "region", index: region.index },
          prompt,
          cropEvidence(source, rect, `Region ${regionLabel(region)}`),
          areaKey(source, rect),
        );
      }),
    );
    const rejected: string[] = [];
    const unjudged: string[] = [];
    pending.forEach((region, i) => {
      const judgement = regionJudgements[i];
      if (!judgement) return;
      region.verdictIndex = record(judgement);
      region.passed = accepts(judgement.answer, ai.minConfidence);
      if (region.passed) return;
      const answer = judgement.answer;
      if (answer && !answer.equivalent) {
        rejected.push(`${regionLabel(region)}: ${firstSentence(answer.explanation)}`);
      } else {
        unjudged.push(
          `${regionLabel(region)} (${answer ? notConfident(answer.confidence, ai.minConfidence) : (judgement.verdict.error ?? "no answer")})`,
        );
      }
    });

    const outcome = (
      status: AiReviewOutcome["status"],
      pass: boolean,
      message: string,
      reviewRequired = false,
    ) => ({
      status,
      pass,
      message,
      verdicts,
      regions,
      clusters,
      reviewRequired,
    });

    if (rejected.length > 0) {
      return outcome("ai-rejected", false, `AI rejected region ${rejected.join("; ")}`);
    }
    if (unjudged.length > 0) {
      const reasons = input.reasons ? `${input.reasons}; ` : "";
      return outcome("failed", false, `${reasons}AI could not judge region ${unjudged.join(", ")}`);
    }

    const deterministicFailure =
      input.comparison.status === "different" || input.comparison.status === "size-mismatch";
    if (!deterministicFailure) {
      return outcome("passed", true, `matches baseline; AI accepted ${pending.length} region(s)`);
    }

    // 2. Rescue of a deterministic failure.
    let rescueNote = "";
    if (ai.rescue !== "off") {
      const areas = sameSize ? clusters.slice(0, RESCUE_AREAS) : [];
      const evidence: ContentPart[] = areas.flatMap((cluster, i) =>
        cropEvidence(source, cluster.rect, `Area ${i + 1}`),
      );
      evidence.push(overviewEvidence(input.baseline, input.actual));
      const passedRules = regions
        .filter((r) => r.passed && r.rect !== null)
        .map((r) => `${r.type} ${regionLabel(r)}`);
      const prompt = rescuePrompt({
        reasons: input.reasons,
        passedRules,
        areas: areas.length,
        ...(sameSize
          ? {}
          : {
              sizeChange: {
                from: `${input.baseline.width}x${input.baseline.height}`,
                to: `${input.actual.width}x${input.actual.height}`,
              },
            }),
      });
      const target = { type: "image" as const, index: 0 };
      if (ai.rescue === "review" && input.decided) {
        // A person decided on these same differences: the model may answer something else now, and is not asked. Its
        // answer is only shown when it is known.
        const known = await recall(context, {
          kind: "rescue",
          target,
          system,
          prompt,
          evidence,
          evidenceKey: input.evidenceHash,
        });
        if (known?.answer && accepts(known.answer, ai.minConfidence)) record(known);
        return outcome(
          "ai-rescued",
          !options.failOnPending,
          "the same differences that a person reviewed",
          true,
        );
      }
      const judgement = await ask("rescue", target, prompt, evidence, input.evidenceHash);
      record(judgement);
      const answer = judgement.answer;
      if (answer && accepts(answer, ai.minConfidence)) {
        const review = ai.rescue === "review";
        const confidence = answer.confidence.toFixed(2);
        const message = `AI rescued (${confidence}): ${firstSentence(answer.explanation)}${review ? " — needs review" : ""}`;
        return outcome("ai-rescued", !review || !options.failOnPending, message, review);
      }
      if (answer && !answer.equivalent) {
        return outcome(
          "ai-rejected",
          false,
          `${input.reasons}; AI confirmed the change: ${firstSentence(answer.explanation)}`,
        );
      }
      rescueNote = answer
        ? ` (${notConfident(answer.confidence, ai.minConfidence)}: ${firstSentence(answer.explanation)})`
        : ` (AI unavailable: ${judgement.verdict.error ?? "no answer"})`;
    }

    // 3. Explanations of the changes when no rescue was attempted (never change the result).
    let explanation = "";
    if (ai.explain && ai.rescue === "off" && sameSize && clusters.length > 0) {
      const explained = await Promise.all(
        clusters
          .slice(0, EXPLAIN_AREAS)
          .map((cluster, i) =>
            ask(
              "explain",
              { type: "cluster", index: i },
              explainPrompt({ label: `area ${i + 1}` }),
              cropEvidence(source, cluster.rect, `Area ${i + 1}`),
              areaKey(source, cluster.rect),
            ),
          ),
      );
      explained.forEach((judgement, i) => {
        const cluster = clusters[i];
        if (cluster) cluster.verdictIndex = record(judgement);
      });
      const first = explained[0]?.answer;
      if (first) explanation = `; AI: ${firstSentence(first.explanation)}`;
    }
    return outcome("failed", false, `${input.reasons}${rescueNote}${explanation}`);
  };
}

/**
 * Builds the reviewer from the configuration, or undefined when `ai` is not configured.
 * The verdict cache lives in `<outputDir>/ai-cache` when `ai.cache` is on.
 */
export function aiReviewerFromConfig(
  config: ResolvedConfig,
  context: { rootDir: string; env: Record<string, string | undefined>; fetch?: typeof fetch },
): AiReviewer | undefined {
  if (!config.ai) return undefined;
  const model = createVisionModel(config.ai.provider, {
    env: context.env,
    rootDir: context.rootDir,
    timeoutMs: config.ai.timeoutMs,
    ...(context.fetch ? { fetch: context.fetch } : {}),
  });
  const cache = config.ai.cache
    ? createVerdictCache(join(context.rootDir, config.outputDir, "ai-cache"))
    : null;
  return createAiReviewer({ ai: config.ai, model, cache, failOnPending: config.review.failOnPending });
}
