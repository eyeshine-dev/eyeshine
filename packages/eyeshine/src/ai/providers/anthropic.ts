// Provider for the Anthropic Messages API.
import type { VisionModel, VisionRequest, VisionResponse } from "../types";
import {
  adaptable,
  defaultTemperature,
  expandLabels,
  type ProviderOptions,
  postJson,
  toBase64,
  trimBaseURL,
} from "./common";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Anthropic Messages API: `POST <baseURL>/v1/messages` (baseURL default "https://api.anthropic.com", trailing slashes
 * removed).
 * - Headers: `content-type: application/json`, `x-api-key: <apiKey>` (when set), `anthropic-version: 2023-06-01`,
 *   plus `headers`.
 * - Body: `{ model, system, max_tokens: request.maxTokens ?? 1024, temperature (defaultTemperature),
 *   messages: [{ role: "user", content: [...] }] }`; content from `expandLabels(request.parts)`: text →
 *   `{ type: "text", text }`, image → `{ type: "image", source: { type: "base64", media_type: "image/png", data } }`.
 *   `responseSchema` is not sent (the prompt asks for JSON).
 * - Response text: the `text` of every `content[]` item with `type === "text"`, concatenated. Usage:
 *   `usage.input_tokens` / `usage.output_tokens`.
 * - HTTP through `postJson(options, { label: "anthropic", url, headers, body, signal: request.signal })` from "./common"
 *   (retries, timeouts, aborts, `anthropic HTTP <status>: ...` errors). `adaptable` sends the request again without
 *   the default temperature: Claude rejects it since Opus 4.7.
 * - No text → `Error("anthropic: empty response")`.
 */
export function createAnthropicModel(options: ProviderOptions): VisionModel {
  const temperature = defaultTemperature(options);
  return {
    provider: "anthropic",
    model: options.model,
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    complete: async (request: VisionRequest): Promise<VisionResponse> => {
      const content = expandLabels(request.parts).map((part) =>
        part.type === "text"
          ? { type: "text", text: part.text }
          : {
              type: "image",
              source: { type: "base64", media_type: "image/png", data: toBase64(part.png) },
            },
      );
      const build = () => ({
        model: options.model,
        system: request.system,
        max_tokens: request.maxTokens ?? 1024,
        ...temperature.of(request),
        messages: [{ role: "user", content }],
      });
      const headers: Record<string, string> = { "anthropic-version": "2023-06-01" };
      if (options.apiKey !== undefined) headers["x-api-key"] = options.apiKey;
      const url = `${trimBaseURL(options.baseURL ?? "https://api.anthropic.com")}/v1/messages`;
      const data: unknown = await postJson(options, {
        label: "anthropic",
        url,
        headers,
        ...adaptable(build, temperature.notice),
        signal: request.signal,
      });

      const answer: Record<string, unknown> = isRecord(data) ? data : {};
      const items: unknown[] = Array.isArray(answer.content) ? answer.content : [];
      const texts: string[] = [];
      for (const item of items) {
        if (isRecord(item) && item.type === "text" && typeof item.text === "string") {
          texts.push(item.text);
        }
      }
      const text = texts.join("");
      if (text === "") throw new Error("anthropic: empty response");

      const response: VisionResponse = { text };
      if (isRecord(answer.usage)) {
        const usage: { inputTokens?: number; outputTokens?: number } = {};
        if (typeof answer.usage.input_tokens === "number") usage.inputTokens = answer.usage.input_tokens;
        if (typeof answer.usage.output_tokens === "number") usage.outputTokens = answer.usage.output_tokens;
        response.usage = usage;
      }
      return response;
    },
  };
}
