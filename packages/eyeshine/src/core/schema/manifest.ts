// Run manifest: the single contract between runners, reports, the review UI,
// CI integrations, the MCP server and future native adapters.
import { z } from "zod";
import { AiVerdictSchema } from "./ai";

export const MANIFEST_SCHEMA_VERSION = 1 as const;

const IntRectSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
});

export const CheckStatusSchema = z.enum([
  /** Identical or within every deterministic rule. */
  "passed",
  /** Deterministic failure (and AI rescue disabled, unavailable or not confident). */
  "failed",
  /** No baseline existed; the capture was stored as the new baseline. */
  "new",
  /** Failed deterministically but the AI judged it equivalent; needs human review under policy `review`. */
  "ai-rescued",
  /** The AI looked at the differences and confirmed the failure. */
  "ai-rejected",
  /** The check could not run (capture error, invalid regions, I/O error…). */
  "error",
]);
export type CheckStatus = z.infer<typeof CheckStatusSchema>;

export const ReviewDecisionSchema = z.object({
  /**
   * - `approve`: the difference is acceptable, keep the baseline
   * - `update`: the new capture becomes the baseline
   * - `reject`: the difference is a bug
   */
  action: z.enum(["approve", "update", "reject"]),
  by: z.string().min(1),
  at: z.iso.datetime(),
  reason: z.string().optional(),
  /** Must equal the check's `review.evidenceHash`; a decision never applies to different evidence. */
  evidenceHash: z.string().min(1),
});
export type ReviewDecision = z.infer<typeof ReviewDecisionSchema>;

export const RegionResultSchema = z.object({
  index: z.number().int().min(0),
  name: z.string().optional(),
  type: z.enum(["ignore", "tolerance", "displacement", "ai"]),
  selector: z.string().optional(),
  /** Resolved rect in image pixels; null when the selector matched nothing. */
  rect: IntRectSchema.nullable(),
  diffPixels: z.number().int().min(0),
  diffRatio: z.number().min(0).max(1),
  passed: z.boolean(),
  shift: z.object({ dx: z.number().int(), dy: z.number().int() }).optional(),
  /** Index into `ai.verdicts` of the verdict that judged this region. */
  verdictIndex: z.number().int().min(0).optional(),
});
export type RegionResult = z.infer<typeof RegionResultSchema>;

export const ClusterResultSchema = z.object({
  rect: IntRectSchema,
  pixelCount: z.number().int().min(0),
  /** Index into `ai.verdicts` of the explanation of this cluster. */
  verdictIndex: z.number().int().min(0).optional(),
});
export type ClusterResult = z.infer<typeof ClusterResultSchema>;

export const CheckResultSchema = z.object({
  /**
   * Stable id derived from the test title path and the check name, unique in the run. When the check ran in several
   * projects (browsers, devices), "." and `variant` are added: "home--title.mobile".
   */
  id: z.string().min(1),
  /** Project that this result belongs to, only when the check ran in several. */
  variant: z.string().min(1).optional(),
  name: z.string().min(1),
  test: z.object({
    title: z.string(),
    titlePath: z.array(z.string()),
    file: z.string().optional(),
    project: z.string().optional(),
    retry: z.number().int().min(0).optional(),
  }),
  fingerprint: z.string().min(1),
  status: CheckStatusSchema,
  message: z.string().optional(),
  baseline: z.object({
    /** Repo-relative path of the baseline that was used (or written). */
    path: z.string().optional(),
    source: z.enum(["exact", "fallback", "none"]),
    hash: z.string().optional(),
  }),
  /** Paths relative to the run directory. */
  artifacts: z.object({
    actual: z.string().optional(),
    diff: z.string().optional(),
    baseline: z.string().optional(),
  }),
  image: z
    .object({
      width: z.number().int().min(0),
      height: z.number().int().min(0),
      dpr: z.number().positive(),
    })
    .optional(),
  comparison: z
    .object({
      diffPixels: z.number().int().min(0),
      aaPixels: z.number().int().min(0),
      totalPixels: z.number().int().min(0),
      diffRatio: z.number().min(0).max(1),
      threshold: z.number().min(0).max(1),
      maxDiffRatio: z.number().min(0).max(1),
    })
    .optional(),
  regions: z.array(RegionResultSchema).default([]),
  clusters: z.array(ClusterResultSchema).default([]),
  ai: z.object({ verdicts: z.array(AiVerdictSchema) }).optional(),
  /** Problems that do not change the result, such as a region selector that matches no element. */
  warnings: z.array(z.string()).optional(),
  review: z
    .object({
      required: z.boolean(),
      /** Hash of the differences that the review applies to (core/evidence.ts). */
      evidenceHash: z.string().min(1),
      decision: ReviewDecisionSchema.optional(),
    })
    .optional(),
  durationMs: z.number().int().min(0),
});
export type CheckResult = z.output<typeof CheckResultSchema>;

export const RunSummarySchema = z.object({
  total: z.number().int().min(0),
  passed: z.number().int().min(0),
  failed: z.number().int().min(0),
  new: z.number().int().min(0),
  aiRescued: z.number().int().min(0),
  aiRejected: z.number().int().min(0),
  error: z.number().int().min(0),
  /** AI-rescued checks that require review and have no decision yet. */
  pendingReview: z.number().int().min(0),
  /** AI-rescued checks that a person rejected (they fail the run); only present when there are any. */
  rejected: z.number().int().min(0).optional(),
});
export type RunSummary = z.infer<typeof RunSummarySchema>;

export const RunManifestSchema = z.object({
  $schema: z.string().optional(),
  schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION),
  tool: z.object({ name: z.literal("eyeshine"), version: z.string() }),
  run: z.object({
    id: z.string().min(1),
    runner: z.enum(["playwright", "cypress", "cli"]),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().optional(),
    ci: z
      .object({
        provider: z.string(),
        sha: z.string().optional(),
        ref: z.string().optional(),
        pr: z.number().int().optional(),
        url: z.string().optional(),
      })
      .optional(),
  }),
  checks: z.array(CheckResultSchema),
  summary: RunSummarySchema,
  /** Problems of the configuration that the run showed, such as a selector that matches no element of any page. */
  warnings: z.array(z.string()).optional(),
});
export type RunManifest = z.output<typeof RunManifestSchema>;
