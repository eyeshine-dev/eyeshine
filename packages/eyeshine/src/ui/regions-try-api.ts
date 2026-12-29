// Prompt playground of the region editor: tries one AI region rule against a check's screenshots with the configured
// model (see ai/try-rule.ts). Each try is a real model request on the user's key, so the server runs one at a time.
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { createVerdictCache } from "../ai/cache";
import { createVisionModel } from "../ai/model";
import { tryAiRule } from "../ai/try-rule";
import type { VisionModel } from "../ai/types";
import type { ResolvedConfig } from "../core/schema/config";
import type { CheckResult } from "../core/schema/manifest";
import { CssRectSchema } from "../core/schema/regions";
import { decodePng } from "../engine/image";
import { RegionsError } from "./regions-api";
import { resolveInside } from "./sandbox";
import type { TryRuleResult } from "./types";

const TryRuleRequestSchema = z
  .object({
    rule: z
      .object({
        name: z.string().min(1).max(120).optional(),
        rect: CssRectSchema,
        padding: z.number().int().min(0).max(200).optional(),
        prompt: z
          .string()
          .max(2000)
          .refine((p) => p.trim() !== "", "Write the rule the AI should apply"),
      })
      .strict(),
  })
  .strict();

export interface TryRegionContext {
  rootDir: string;
  config: ResolvedConfig;
  /** Directory of the run the check belongs to. */
  runDir: string;
  check: CheckResult;
  /** Model override (tests); default: the configured provider. */
  model?: VisionModel;
  env?: Record<string, string | undefined>;
}

async function readArtifact(runDir: string, path: string | undefined, what: string) {
  const file = path === undefined ? null : resolveInside(resolve(runDir), path);
  if (file === null) throw new RegionsError(409, `This check has no ${what} image to compare.`);
  try {
    return decodePng(new Uint8Array(await readFile(file)));
  } catch {
    throw new RegionsError(409, `The ${what} image of this check cannot be read.`);
  }
}

/** Validates the request and tries the rule. Errors are RegionsError (HTTP status + message). */
export async function tryRegion(ctx: TryRegionContext, body: unknown): Promise<TryRuleResult> {
  const ai = ctx.config.ai;
  if (!ai) {
    throw new RegionsError(
      409,
      "AI is not configured: add an `ai` section to the eyeshine config to try rules.",
    );
  }
  const parsed = TryRuleRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? ` (${issue.path.join(".")})` : "";
    throw new RegionsError(400, `Invalid rule${where}: ${issue?.message ?? "invalid"}`);
  }
  const baseline = await readArtifact(ctx.runDir, ctx.check.artifacts.baseline, "baseline");
  const actual = await readArtifact(ctx.runDir, ctx.check.artifacts.actual, "actual");
  let model: VisionModel;
  try {
    model =
      ctx.model ??
      createVisionModel(ai.provider, {
        env: ctx.env ?? process.env,
        rootDir: ctx.rootDir,
        timeoutMs: ai.timeoutMs,
      });
  } catch (error) {
    throw new RegionsError(
      409,
      `The AI provider cannot be used: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const cache = ai.cache ? createVerdictCache(join(ctx.rootDir, ctx.config.outputDir, "ai-cache")) : null;
  return tryAiRule({
    baseline,
    actual,
    dpr: ctx.check.image?.dpr ?? 1,
    rule: parsed.data.rule,
    comparison: ctx.config.comparison,
    model,
    cache,
    language: ai.language,
    minConfidence: ai.minConfidence,
  });
}
