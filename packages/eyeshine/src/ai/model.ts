// Builds a VisionModel from the `ai.provider` configuration.
import { resolve } from "node:path";
import { isCi } from "../core/ci";
import type { AiProviderConfig } from "../core/schema/config";
import { createAnthropicModel } from "./providers/anthropic";
import type { ProviderOptions } from "./providers/common";
import { createGeminiModel } from "./providers/gemini";
import { createCopilotModel } from "./providers/github-copilot";
import { createOpenAiCompatibleModel } from "./providers/openai-compatible";
import { createReplayModel } from "./replay";
import type { VisionModel } from "./types";

export interface ModelContext {
  /** Environment used for API keys, `${NAME}` references in headers and EYESHINE_AI_REPLAY. */
  env: Record<string, string | undefined>;
  /** Directory that relative paths of the provider (cassetteDir) are resolved against. */
  rootDir: string;
  /** Per-request timeout in ms (from `ai.timeoutMs`). */
  timeoutMs?: number;
  /** fetch implementation (tests). */
  fetch?: typeof fetch;
}

/**
 * Replaces every `${NAME}` in `value` (NAME = letters, digits and underscores) with `env[NAME]`.
 * @throws {Error} `Environment variable <NAME> is not set (needed by <purpose>)` when the variable is missing or empty.
 */
export function expandEnv(value: string, env: ModelContext["env"], purpose: string): string {
  return value.replace(/\$\{(\w+)\}/g, (_match, name: string) => {
    const v = env[name];
    if (v === undefined || v === "") {
      throw new Error(`Environment variable ${name} is not set (needed by ${purpose})`);
    }
    return v;
  });
}

/** Resolves the environment variable named `name` (not a template); same rule and error as expandEnv. */
function requireEnv(name: string, env: ModelContext["env"], purpose: string): string {
  const value = env[name];
  if (value === undefined || value === "") {
    throw new Error(`Environment variable ${name} is not set (needed by ${purpose})`);
  }
  return value;
}

/**
 * Creates the model described by a provider configuration (as validated by AiProviderSchema).
 *
 * - `temperature`, when set, goes to every provider that has it.
 * - `openai-compatible` → `createOpenAiCompatibleModel` with `model`, `baseURL`, `apiKey`, `headers`, and
 *   `timeoutMs` / `fetch` from the context. `apiKey = env[apiKeyEnv]` when `apiKeyEnv` is set (missing or empty →
 *   the expandEnv error with purpose "the openai-compatible provider"); no `apiKeyEnv` → no key. Every header value
 *   goes through `expandEnv(value, env, "the openai-compatible provider")`.
 * - `anthropic` / `gemini` → `createAnthropicModel` / `createGeminiModel` with `model`, `baseURL` (when set),
 *   `apiKey = env[apiKeyEnv]` (required: missing or empty → the expandEnv error with purpose "the anthropic provider" /
 *   "the gemini provider"), `timeoutMs`, `fetch`.
 * - `github-copilot` → `createCopilotModel` with `model`, `timeoutMs` and `token = env[apiKeyEnv]` when `apiKeyEnv` is
 *   set (missing or empty → the expandEnv error with purpose "the github-copilot provider").
 * - `replay` → `createReplayModel({ cassetteDir: resolve(ctx.rootDir, cassetteDir), mode, inner })` where
 *   - mode = `env.EYESHINE_AI_REPLAY` when it is non-empty (it must be "replay", "record" or "auto", otherwise
 *     `TypeError("EYESHINE_AI_REPLAY must be replay, record or auto")`), else the configured `mode`, else "replay" on CI
 *     and "auto" elsewhere;
 *   - inner = `createVisionModel(provider.record, ctx)` only when the mode is not "replay" and `record` is configured
 *     (so replaying never needs API keys); otherwise undefined. Mode "record" without a record provider throws the
 *     TypeError of createReplayModel.
 *
 * Optional values that are not available are left out of the provider options (never passed as `undefined`).
 */
export function createVisionModel(provider: AiProviderConfig, ctx: ModelContext): VisionModel {
  const common: Pick<ProviderOptions, "timeoutMs" | "fetch" | "temperature"> = {
    ...(ctx.timeoutMs !== undefined ? { timeoutMs: ctx.timeoutMs } : {}),
    ...(ctx.fetch !== undefined ? { fetch: ctx.fetch } : {}),
    ...("temperature" in provider && provider.temperature !== undefined
      ? { temperature: provider.temperature }
      : {}),
  };
  switch (provider.type) {
    case "openai-compatible": {
      const purpose = "the openai-compatible provider";
      const options: ProviderOptions = {
        model: provider.model,
        baseURL: provider.baseURL,
        ...common,
      };
      if (provider.apiKeyEnv !== undefined) {
        options.apiKey = requireEnv(provider.apiKeyEnv, ctx.env, purpose);
      }
      if (provider.headers !== undefined) {
        options.headers = Object.fromEntries(
          Object.entries(provider.headers).map(([k, v]) => [k, expandEnv(v, ctx.env, purpose)]),
        );
      }
      return createOpenAiCompatibleModel(options);
    }
    case "anthropic": {
      const purpose = "the anthropic provider";
      const options: ProviderOptions = {
        model: provider.model,
        ...common,
      };
      options.apiKey = requireEnv(provider.apiKeyEnv, ctx.env, purpose);
      if (provider.baseURL !== undefined) {
        options.baseURL = provider.baseURL;
      }
      return createAnthropicModel(options);
    }
    case "gemini": {
      const purpose = "the gemini provider";
      const options: ProviderOptions = {
        model: provider.model,
        ...common,
      };
      options.apiKey = requireEnv(provider.apiKeyEnv, ctx.env, purpose);
      if (provider.baseURL !== undefined) {
        options.baseURL = provider.baseURL;
      }
      return createGeminiModel(options);
    }
    case "github-copilot":
      return createCopilotModel({
        model: provider.model,
        ...(ctx.timeoutMs !== undefined ? { timeoutMs: ctx.timeoutMs } : {}),
        ...(provider.apiKeyEnv !== undefined
          ? { token: requireEnv(provider.apiKeyEnv, ctx.env, "the github-copilot provider") }
          : {}),
      });
    case "replay": {
      const fromEnv = ctx.env.EYESHINE_AI_REPLAY;
      let mode = provider.mode ?? (isCi(ctx.env) ? "replay" : "auto");
      if (fromEnv !== undefined && fromEnv !== "") {
        if (fromEnv !== "replay" && fromEnv !== "record" && fromEnv !== "auto") {
          throw new TypeError("EYESHINE_AI_REPLAY must be replay, record or auto");
        }
        mode = fromEnv;
      }
      const inner =
        mode !== "replay" && provider.record !== undefined
          ? createVisionModel(provider.record, ctx)
          : undefined;
      return createReplayModel({
        cassetteDir: resolve(ctx.rootDir, provider.cassetteDir),
        displayDir: provider.cassetteDir,
        mode,
        ...(inner !== undefined ? { inner } : {}),
      });
    }
  }
}
