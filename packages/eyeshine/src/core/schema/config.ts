// User configuration (`eyeshine.config.ts`), shared by every runner.
import { z } from "zod";
import { RegionRuleSchema } from "./regions";

/**
 * Sampling temperature of the model. Without it, 0: the most repeatable answers, though not always identical. Models
 * that reject the default (most reasoning models only take their own) are asked again without it; a value given here is
 * always sent as it is.
 */
const temperature = z.number().min(0).max(2).optional();

/** Providers that call a real model. */
export const LiveAiProviderSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("openai-compatible"),
    /** e.g. https://api.openai.com/v1, http://localhost:11434/v1 (Ollama), http://localhost:8080/v1 (llama.cpp). */
    baseURL: z.url(),
    model: z.string().min(1),
    /** Name of the environment variable holding the API key (never the key itself). */
    apiKeyEnv: z.string().min(1).optional(),
    /** Extra HTTP headers (values may reference env vars as `${VAR}`). */
    headers: z.record(z.string(), z.string()).optional(),
    temperature,
  }),
  z.object({
    type: z.literal("anthropic"),
    model: z.string().min(1),
    apiKeyEnv: z.string().min(1).default("ANTHROPIC_API_KEY"),
    baseURL: z.url().optional(),
    temperature,
  }),
  z.object({
    type: z.literal("gemini"),
    model: z.string().min(1),
    apiKeyEnv: z.string().min(1).default("GEMINI_API_KEY"),
    baseURL: z.url().optional(),
    temperature,
  }),
  /** GitHub Copilot, with the plan of the user. Needs the optional peer dependency `@microsoft/copilot-sdk`. */
  z.object({
    type: z.literal("github-copilot"),
    /**
     * Model id as Copilot names it; it must be able to see images. "auto": Copilot chooses, and the free plan only
     * allows that.
     */
    model: z.string().min(1),
    /**
     * Name of the environment variable holding a GitHub token. Without it: COPILOT_GITHUB_TOKEN, GH_TOKEN or
     * GITHUB_TOKEN when set, else the session of the `copilot` or `gh` commands.
     */
    apiKeyEnv: z.string().min(1).optional(),
    /** Copilot does not let anybody choose it: an error is better than a setting that does nothing. */
    temperature: z.never({ error: "GitHub Copilot has no temperature setting: remove it" }).optional(),
  }),
]);
export type LiveAiProviderConfig = z.output<typeof LiveAiProviderSchema>;

export const AiProviderSchema = z.discriminatedUnion("type", [
  ...LiveAiProviderSchema.options,
  z.object({
    /** Recorded answers ("cassettes"), so that CI needs neither a model nor a key. */
    type: z.literal("replay"),
    /** Directory of the recorded answers, committed to the repo (relative to the config file). */
    cassetteDir: z.string().min(1).default("eyeshine/cassettes"),
    /**
     * When omitted: `replay` on CI, `auto` locally.
     * - `replay`: only recorded answers; without one, the check keeps its deterministic result and the run saves the
     *   question for `eyeshine record`
     * - `record`: always call `record` and save the answer
     * - `auto`: replay when recorded, otherwise call `record` and save
     * Overridden by the `EYESHINE_AI_REPLAY` environment variable (`replay` | `record` | `auto`).
     */
    mode: z.enum(["replay", "record", "auto"]).optional(),
    /** Your model: the one that gives the answers to record. */
    record: LiveAiProviderSchema.optional(),
  }),
]);
export type AiProviderConfig = z.output<typeof AiProviderSchema>;

export const AiConfigSchema = z.object({
  provider: AiProviderSchema,
  /** Explain every remaining difference (never changes a result). */
  explain: z.boolean().default(true),
  /**
   * What happens when the AI considers a failing comparison equivalent:
   * - `off`: the test fails anyway (the explanation is still recorded)
   * - `review`: the test passes as `ai-rescued` and a human must approve it
   * - `pass`: the test passes as `ai-rescued` without review
   */
  rescue: z.enum(["off", "review", "pass"]).default("review"),
  /** Minimum confidence (0..1) required for a rescue or an AI-region acceptance. */
  minConfidence: z.number().min(0).max(1).default(0.7),
  /** Cache verdicts by content hash so re-runs are free and deterministic. */
  cache: z.boolean().default(true),
  maxConcurrency: z.number().int().min(1).max(16).default(2),
  timeoutMs: z.number().int().positive().default(60_000),
  /** Language of the explanations (BCP-47, e.g. "en", "es"). */
  language: z.string().min(2).default("en"),
});
export type AiConfig = z.output<typeof AiConfigSchema>;

export const ComparisonConfigSchema = z.object({
  /** Per-pixel perceptual threshold, 0..1 (lower = stricter). */
  threshold: z.number().min(0).max(1).default(0.1),
  /** Count anti-aliased pixels as differences. */
  includeAA: z.boolean().default(false),
  /** Allowed ratio of differing pixels outside regions, 0..1. */
  maxDiffRatio: z.number().min(0).max(1).default(0),
  /** Gap in pixels under which changed pixels are grouped into one cluster. */
  clusterMergeDistance: z.number().int().min(0).max(200).default(8),
});

export const StabilizeConfigSchema = z.object({
  animations: z.enum(["disabled", "allow"]).default("disabled"),
  caret: z.enum(["hide", "initial"]).default("hide"),
  waitForFonts: z.boolean().default(true),
  /** Selectors hidden (visibility: hidden) before every capture. */
  hide: z.array(z.string().min(1)).default([]),
  /** Extra CSS injected before every capture. */
  css: z.string().optional(),
  /** Extra wait after stabilisation, in ms. */
  settleMs: z.number().int().min(0).max(10_000).default(0),
});

export const FingerprintConfigSchema = z.object({
  browser: z.boolean().default(true),
  viewport: z.boolean().default(true),
  dpr: z.boolean().default(true),
  platform: z.boolean().default(true),
});

export const ConfigSchema = z.object({
  /** Where baselines are stored (committed to the repo). */
  baselinesDir: z.string().min(1).default("eyeshine/baselines"),
  /** Where region sidecar files are stored (committed to the repo). */
  regionsDir: z.string().min(1).default("eyeshine/regions"),
  /** Run output: manifests, actual/diff images, reports, AI cache (git-ignored). */
  outputDir: z.string().min(1).default(".eyeshine"),
  /** Selectors ignored in every check of the project (a clock, an ad). Shorthand for `regions` of type "ignore". */
  ignore: z.array(z.string().min(1)).default([]),
  /**
   * Region rules of every check of the project. They only apply to the pages that have the element, and a rule of a
   * test for the same selector replaces them. They need a `selector`: a `rect` is a different place in each capture.
   */
  regions: z
    .array(
      RegionRuleSchema.refine((rule) => rule.selector !== undefined, {
        message: "Regions of the project need a `selector`",
        path: ["selector"],
      }),
    )
    .default([]),
  comparison: ComparisonConfigSchema.prefault({}),
  stabilize: StabilizeConfigSchema.prefault({}),
  fingerprint: FingerprintConfigSchema.prefault({}),
  /**
   * Baseline lookup when no baseline exists for the current fingerprint:
   * - `off`: treat as missing
   * - `any-fingerprint`: use a baseline of another environment (reported as `fallback`)
   */
  fallback: z.enum(["off", "any-fingerprint"]).default("off"),
  /**
   * Missing baseline policy. When omitted: `fail` on CI, `write` locally.
   * - `write`: save the capture as the new baseline, check status `new` (does not fail)
   * - `write-and-fail`: save it and fail the test
   * - `fail`: do not save, fail the test
   */
  missingBaseline: z.enum(["write", "write-and-fail", "fail"]).optional(),
  ai: AiConfigSchema.optional(),
  review: z
    .object({
      /** Fail the runner while AI-rescued checks are pending review (when no separate review check is used). */
      failOnPending: z.boolean().default(false),
    })
    .prefault({}),
});

/** Configuration as written by users. */
export type EyeshineConfig = z.input<typeof ConfigSchema>;
/** Configuration after validation and defaults. */
export type ResolvedConfig = z.output<typeof ConfigSchema>;

/** Identity helper that gives type checking and autocompletion in `eyeshine.config.ts`. */
export function defineConfig(config: EyeshineConfig): EyeshineConfig {
  return config;
}

/** Validates a user configuration and applies defaults. Throws a `ZodError` when invalid. */
export function resolveConfig(config: EyeshineConfig = {}): ResolvedConfig {
  return ConfigSchema.parse(config);
}
