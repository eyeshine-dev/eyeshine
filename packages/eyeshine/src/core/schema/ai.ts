// AI verdicts as produced by models and as stored in the run manifest.
import { z } from "zod";

export const DiffCategorySchema = z.enum([
  "rendering-noise",
  "dynamic-content",
  "displacement",
  "content-change",
  "missing-element",
  "added-element",
  "style-change",
  "layout-change",
  "other",
]);
export type DiffCategory = z.infer<typeof DiffCategorySchema>;

/** JSON object every model must return (validated before use). */
export const AiAnswerSchema = z.object({
  /** True when the actual image is an acceptable version of the baseline under the given rules. */
  equivalent: z.boolean(),
  category: DiffCategorySchema,
  /** Model self-reported confidence, 0..1. */
  confidence: z.number().min(0).max(1),
  /** Short, concrete explanation of what changed (or why it is acceptable). */
  explanation: z.string().min(1).max(1500),
});
export type AiAnswer = z.infer<typeof AiAnswerSchema>;

export const AiVerdictSchema = z.object({
  /**
   * - `region`: judgement of an AI region (can change the result)
   * - `rescue`: judgement of a whole failing comparison (can change the result, per policy)
   * - `explain`: explanation of a change cluster (never changes the result)
   */
  kind: z.enum(["region", "rescue", "explain"]),
  target: z
    .object({
      type: z.enum(["region", "cluster", "image"]),
      index: z.number().int().min(0),
    })
    .optional(),
  equivalent: z.boolean().optional(),
  category: DiffCategorySchema.optional(),
  confidence: z.number().min(0).max(1).optional(),
  explanation: z.string(),
  provider: z.string(),
  model: z.string(),
  /** Hash of (images, prompt, model): identical evidence returns the cached verdict. */
  cacheKey: z.string(),
  cached: z.boolean(),
  latencyMs: z.number().int().min(0).optional(),
  /** Set when the model call failed; the verdict then never changes a result. */
  error: z.string().optional(),
  /** Set with `error` when nobody has recorded the answer: name of the question saved in the run (core/questions.ts). */
  unanswered: z.string().optional(),
});
export type AiVerdict = z.infer<typeof AiVerdictSchema>;
