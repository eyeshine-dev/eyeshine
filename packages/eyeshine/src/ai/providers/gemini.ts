// Provider for the Google Gemini generateContent API.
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
 * Gemini API: `POST <baseURL>/v1beta/models/<model>:generateContent` (baseURL default
 * "https://generativelanguage.googleapis.com", trailing slashes removed; the model is URL-encoded).
 * - Headers: `content-type: application/json`, `x-goog-api-key: <apiKey>` (when set), plus `headers`.
 * - Body: `{ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [...] }],
 *   generationConfig: { temperature (defaultTemperature), maxOutputTokens: request.maxTokens ?? 1024,
 *   responseMimeType: "application/json" } }`; parts from `expandLabels(request.parts)`: text → `{ text }`, image →
 *   `{ inlineData: { mimeType: "image/png", data } }`.
 * - Response text: the `text` fields of `candidates[0].content.parts[]`, concatenated. Usage:
 *   `usageMetadata.promptTokenCount` / `usageMetadata.candidatesTokenCount`.
 * - HTTP through `postJson(options, { label: "gemini", url, headers, body, signal: request.signal })` from "./common"
 *   (retries, timeouts, aborts, `gemini HTTP <status>: ...` errors). `adaptable` sends the request again without
 *   the default temperature.
 * - No text → `Error("gemini: empty response")`.
 */
export function createGeminiModel(options: ProviderOptions): VisionModel {
  const temperature = defaultTemperature(options);
  return {
    provider: "gemini",
    model: options.model,
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    complete: async (request: VisionRequest): Promise<VisionResponse> => {
      const parts = expandLabels(request.parts).map((part) =>
        part.type === "text"
          ? { text: part.text }
          : { inlineData: { mimeType: "image/png", data: toBase64(part.png) } },
      );
      const build = () => ({
        systemInstruction: { parts: [{ text: request.system }] },
        contents: [{ role: "user", parts }],
        generationConfig: {
          ...temperature.of(request),
          maxOutputTokens: request.maxTokens ?? 1024,
          responseMimeType: "application/json",
        },
      });
      const headers: Record<string, string> = {};
      if (options.apiKey !== undefined) headers["x-goog-api-key"] = options.apiKey;
      const baseURL = trimBaseURL(options.baseURL ?? "https://generativelanguage.googleapis.com");
      const url = `${baseURL}/v1beta/models/${encodeURIComponent(options.model)}:generateContent`;
      const data: unknown = await postJson(options, {
        label: "gemini",
        url,
        headers,
        ...adaptable(build, temperature.notice),
        signal: request.signal,
      });

      const answer: Record<string, unknown> = isRecord(data) ? data : {};
      const candidates: unknown[] = Array.isArray(answer.candidates) ? answer.candidates : [];
      const first: unknown = candidates[0];
      const candidate: Record<string, unknown> = isRecord(first) ? first : {};
      const content: Record<string, unknown> = isRecord(candidate.content) ? candidate.content : {};
      const responseParts: unknown[] = Array.isArray(content.parts) ? content.parts : [];
      const texts: string[] = [];
      for (const part of responseParts) {
        if (isRecord(part) && typeof part.text === "string") texts.push(part.text);
      }
      const text = texts.join("");
      if (text === "") throw new Error("gemini: empty response");

      const response: VisionResponse = { text };
      if (isRecord(answer.usageMetadata)) {
        const usage: { inputTokens?: number; outputTokens?: number } = {};
        if (typeof answer.usageMetadata.promptTokenCount === "number") {
          usage.inputTokens = answer.usageMetadata.promptTokenCount;
        }
        if (typeof answer.usageMetadata.candidatesTokenCount === "number") {
          usage.outputTokens = answer.usageMetadata.candidatesTokenCount;
        }
        response.usage = usage;
      }
      return response;
    },
  };
}
