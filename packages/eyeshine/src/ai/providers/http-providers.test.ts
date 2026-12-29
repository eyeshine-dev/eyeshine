import { describe, expect, it } from "vitest";
import { createAnthropicModel } from "./anthropic";
import { createGeminiModel } from "./gemini";

type Call = { url: string; init: RequestInit; body: Record<string, unknown> };

function fakeFetch(responses: Array<Response | Error>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {}, body: JSON.parse(String(init?.body ?? "{}")) });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fetch: fn, calls };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const PNG = new Uint8Array([137, 80, 78, 71]);
const parts = [
  { type: "text" as const, text: "compare" },
  { type: "image" as const, png: PNG, label: "Actual" },
];

describe("createAnthropicModel", () => {
  it("calls the Messages API", async () => {
    const { fetch, calls } = fakeFetch([
      json({
        content: [{ type: "text", text: '{"a":' }, { type: "tool_use" }, { type: "text", text: "1}" }],
        usage: { input_tokens: 9, output_tokens: 3 },
      }),
    ]);
    const model = createAnthropicModel({ model: "claude-x", apiKey: "sk", fetch });
    expect([model.provider, model.model]).toEqual(["anthropic", "claude-x"]);
    const res = await model.complete({ system: "sys", parts, responseSchema: { type: "object" } });
    expect(res).toEqual({ text: '{"a":1}', usage: { inputTokens: 9, outputTokens: 3 } });
    const call = calls[0]!;
    expect(call.url).toBe("https://api.anthropic.com/v1/messages");
    const headers = new Headers(call.init.headers);
    expect(headers.get("x-api-key")).toBe("sk");
    expect(headers.get("anthropic-version")).toBe("2023-06-01");
    expect(call.body).toEqual({
      model: "claude-x",
      system: "sys",
      max_tokens: 1024,
      temperature: 0,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "compare" },
            { type: "text", text: "Actual" },
            { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw==" } },
          ],
        },
      ],
    });
  });

  it("retries 5xx and reports errors with its prefix", async () => {
    const retried = fakeFetch([json({}, 529), json({ content: [{ type: "text", text: "ok" }] })]);
    const model = createAnthropicModel({
      model: "m",
      baseURL: "http://proxy/",
      fetch: retried.fetch,
      retryDelayMs: 0,
    });
    expect((await model.complete({ system: "s", parts: [] })).text).toBe("ok");
    expect(retried.calls[0]?.url).toBe("http://proxy/v1/messages");

    const failing = fakeFetch([new Response("nope", { status: 401 })]);
    await expect(
      createAnthropicModel({ model: "m", fetch: failing.fetch }).complete({ system: "s", parts: [] }),
    ).rejects.toThrow("anthropic HTTP 401: nope");

    const empty = fakeFetch([json({ content: [] })]);
    await expect(
      createAnthropicModel({ model: "m", fetch: empty.fetch }).complete({ system: "s", parts: [] }),
    ).rejects.toThrow("anthropic: empty response");
  });
});

describe("temperature", () => {
  const request = { system: "s", parts: [], temperature: 0 };
  const deprecated = () => json({ error: { message: "`temperature` is deprecated for this model." } }, 400);

  it("goes without the default one when Claude rejects it", async () => {
    const text = { content: [{ type: "text", text: "ok" }] };
    const { fetch, calls } = fakeFetch([deprecated(), json(text), json(text)]);
    const model = createAnthropicModel({ model: "claude", fetch, retries: 0 });
    await model.complete(request);
    await model.complete(request);
    expect(calls.map(({ body }) => "temperature" in body)).toEqual([true, false, false]);
  });

  it("goes without the default one when Gemini rejects it", async () => {
    const { fetch, calls } = fakeFetch([
      deprecated(),
      json({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }),
    ]);
    await createGeminiModel({ model: "gemini", fetch, retries: 0 }).complete(request);
    expect(calls.map(({ body }) => (body.generationConfig as Record<string, unknown>).temperature)).toEqual([
      0,
      undefined,
    ]);
  });

  it("sends the one of the user", async () => {
    const claude = fakeFetch([deprecated()]);
    const model = createAnthropicModel({ model: "claude", temperature: 1, fetch: claude.fetch, retries: 0 });
    await expect(model.complete(request)).rejects.toThrow("anthropic HTTP 400");
    expect(claude.calls.map(({ body }) => body.temperature)).toEqual([1]);
    const gemini = fakeFetch([json({ candidates: [{ content: { parts: [{ text: "ok" }] } }] })]);
    await createGeminiModel({ model: "gemini", temperature: 1, fetch: gemini.fetch }).complete(request);
    expect(gemini.calls[0]?.body.generationConfig).toMatchObject({ temperature: 1 });
  });
});

describe("createGeminiModel", () => {
  it("calls generateContent", async () => {
    const { fetch, calls } = fakeFetch([
      json({
        candidates: [{ content: { parts: [{ text: '{"b":' }, { text: "2}" }] } }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 4 },
      }),
    ]);
    const model = createGeminiModel({ model: "gemini-pro/vision", apiKey: "g", fetch });
    expect([model.provider, model.model]).toEqual(["gemini", "gemini-pro/vision"]);
    const res = await model.complete({ system: "sys", parts, temperature: 0.2, maxTokens: 99 });
    expect(res).toEqual({ text: '{"b":2}', usage: { inputTokens: 20, outputTokens: 4 } });
    const call = calls[0]!;
    expect(call.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-pro%2Fvision:generateContent",
    );
    expect(new Headers(call.init.headers).get("x-goog-api-key")).toBe("g");
    expect(call.body).toEqual({
      systemInstruction: { parts: [{ text: "sys" }] },
      contents: [
        {
          role: "user",
          parts: [
            { text: "compare" },
            { text: "Actual" },
            { inlineData: { mimeType: "image/png", data: "iVBORw==" } },
          ],
        },
      ],
      generationConfig: { temperature: 0.2, maxOutputTokens: 99, responseMimeType: "application/json" },
    });
  });

  it("retries 429 and reports errors with its prefix", async () => {
    const retried = fakeFetch([
      new Response("slow down", { status: 429 }),
      json({ candidates: [{ content: { parts: [{ text: "x" }] } }] }),
    ]);
    expect(
      (
        await createGeminiModel({ model: "m", fetch: retried.fetch, retryDelayMs: 0 }).complete({
          system: "s",
          parts: [],
        })
      ).text,
    ).toBe("x");
    expect(retried.calls).toHaveLength(2);

    const failing = fakeFetch([new Response("quota", { status: 403 })]);
    await expect(
      createGeminiModel({ model: "m", fetch: failing.fetch }).complete({ system: "s", parts: [] }),
    ).rejects.toThrow("gemini HTTP 403: quota");
    const empty = fakeFetch([json({ candidates: [] })]);
    await expect(
      createGeminiModel({ model: "m", fetch: empty.fetch }).complete({ system: "s", parts: [] }),
    ).rejects.toThrow("gemini: empty response");
  });
});
