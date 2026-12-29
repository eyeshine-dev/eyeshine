// Provider for OpenAI-compatible chat-completions APIs (OpenAI, Ollama, llama.cpp, vLLM, LM Studio, OpenRouter, LiteLLM…).
import type { VisionModel, VisionRequest, VisionResponse } from "../types";
import type { ProviderOptions } from "./common";
import { adaptable, defaultTemperature, expandLabels, postJson, toBase64, trimBaseURL } from "./common";

/**
 * Creates a VisionModel that calls `POST <baseURL>/chat/completions` (baseURL default "https://api.openai.com/v1",
 * trailing slashes removed).
 *
 * Request body:
 * - `model`; `temperature` (defaultTemperature); `max_tokens` = request.maxTokens ?? 1024;
 * - `messages`: `[{ role: "system", content: request.system }, { role: "user", content: [...] }]` where the user
 *   content comes from `expandLabels(request.parts)`: text → `{ type: "text", text }`, image →
 *   `{ type: "image_url", image_url: { url: "data:image/png;base64,<base64>" } }`;
 * - when `request.responseSchema` is set: `response_format: { type: "json_schema", json_schema: { name: "eyeshine_answer",
 *   schema: request.responseSchema } }`.
 * Headers: `content-type: application/json`, `authorization: Bearer <apiKey>` when apiKey is set, plus `headers`.
 *
 * Response: the text is `choices[0].message.content` — a string, or an array of parts whose `text` fields are
 * concatenated. `usage.prompt_tokens` / `usage.completion_tokens` map to `inputTokens` / `outputTokens` (omitted when
 * absent).
 *
 * HTTP: use `postJson(options, { label: "openai-compatible", url, headers, ...adaptable(build, notice), signal })`
 * from "./common" — it adds `content-type`, merges `options.headers`, and handles retries, timeouts, aborts and the
 * `openai-compatible HTTP <status>: ...` errors. Pass only `authorization` as provider header (when apiKey is set).
 * - `adaptable` leaves out what the server rejects, and later requests do not send it again:
 *   - `response_format`, when `text` mentions it (many local servers do not support JSON-schema output);
 *   - the default temperature (defaultTemperature);
 *   - `max_tokens`, when `text` asks for "max_completion_tokens": those are reasoning models, whose limit would also
 *     count what they think, so they get none. The answer is short because of its schema.
 * - A response without text throws `Error("openai-compatible: empty response")`.
 */
export function createOpenAiCompatibleModel(options: ProviderOptions): VisionModel {
  type UserContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
  const temperature = defaultTemperature(options);
  const unsupported = new Set<"response_format" | "max_tokens">();

  async function complete(request: VisionRequest): Promise<VisionResponse> {
    const url = `${trimBaseURL(options.baseURL ?? "https://api.openai.com/v1")}/chat/completions`;
    const content: UserContentPart[] = expandLabels(request.parts).map((part) =>
      part.type === "text"
        ? { type: "text", text: part.text }
        : { type: "image_url", image_url: { url: `data:image/png;base64,${toBase64(part.png)}` } },
    );
    const build = (): Record<string, unknown> => ({
      model: options.model,
      ...temperature.of(request),
      ...(unsupported.has("max_tokens") ? {} : { max_tokens: request.maxTokens ?? 1024 }),
      messages: [
        { role: "system", content: request.system },
        { role: "user", content },
      ],
      ...(request.responseSchema !== undefined && !unsupported.has("response_format")
        ? {
            response_format: {
              type: "json_schema",
              json_schema: { name: "eyeshine_answer", schema: request.responseSchema },
            },
          }
        : {}),
    });
    const notice = (text: string): void => {
      if (text.includes("response_format")) unsupported.add("response_format");
      if (text.includes("max_completion_tokens")) unsupported.add("max_tokens");
      temperature.notice(text);
    };
    const headers: Record<string, string> =
      options.apiKey !== undefined ? { authorization: `Bearer ${options.apiKey}` } : {};
    const data = await postJson(options, {
      label: "openai-compatible",
      url,
      headers,
      ...adaptable(build, notice),
      signal: request.signal,
    });
    const d = data as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const raw = d.choices?.[0]?.message?.content;
    let text = "";
    if (typeof raw === "string") {
      text = raw;
    } else if (Array.isArray(raw)) {
      for (const part of raw) {
        if (typeof part === "object" && part !== null && "text" in part && typeof part.text === "string") {
          text += part.text;
        }
      }
    }
    if (text === "") {
      throw new Error("openai-compatible: empty response");
    }
    const response: VisionResponse = { text };
    if (d.usage !== undefined) {
      const usage: { inputTokens?: number; outputTokens?: number } = {};
      if (typeof d.usage.prompt_tokens === "number") usage.inputTokens = d.usage.prompt_tokens;
      if (typeof d.usage.completion_tokens === "number") usage.outputTokens = d.usage.completion_tokens;
      response.usage = usage;
    }
    return response;
  }

  return {
    provider: "openai-compatible",
    model: options.model,
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    complete,
  };
}
