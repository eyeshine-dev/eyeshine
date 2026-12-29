import { describe, expect, it } from "vitest";
import { createOpenAiCompatibleModel } from "./openai-compatible";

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

const ok = (content: unknown, usage?: unknown) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }], ...(usage ? { usage } : {}) }), {
    status: 200,
  });

const PNG = new Uint8Array([137, 80, 78, 71]);

describe("createOpenAiCompatibleModel", () => {
  it("sends a chat completion with images and returns the text", async () => {
    const { fetch, calls } = fakeFetch([
      ok('{"equivalent":true}', { prompt_tokens: 12, completion_tokens: 5 }),
    ]);
    const model = createOpenAiCompatibleModel({
      model: "qwen-vl",
      baseURL: "http://localhost:8080/v1/",
      apiKey: "k",
      headers: { "x-extra": "1" },
      fetch,
    });
    expect(model.provider).toBe("openai-compatible");
    expect(model.model).toBe("qwen-vl");
    const res = await model.complete({
      system: "sys",
      parts: [
        { type: "text", text: "compare" },
        { type: "image", png: PNG, label: "Baseline" },
      ],
      responseSchema: { type: "object" },
    });
    expect(res).toEqual({ text: '{"equivalent":true}', usage: { inputTokens: 12, outputTokens: 5 } });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe("http://localhost:8080/v1/chat/completions");
    expect(call.init.method).toBe("POST");
    const headers = new Headers(call.init.headers);
    expect(headers.get("authorization")).toBe("Bearer k");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("x-extra")).toBe("1");
    expect(call.body).toEqual({
      model: "qwen-vl",
      temperature: 0,
      max_tokens: 1024,
      messages: [
        { role: "system", content: "sys" },
        {
          role: "user",
          content: [
            { type: "text", text: "compare" },
            { type: "text", text: "Baseline" },
            { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw==" } },
          ],
        },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: "eyeshine_answer", schema: { type: "object" } },
      },
    });
  });

  it("uses defaults and optional fields", async () => {
    const { fetch, calls } = fakeFetch([
      ok([
        { type: "text", text: "a" },
        { type: "text", text: "b" },
      ]),
    ]);
    const model = createOpenAiCompatibleModel({ model: "gpt", fetch });
    const res = await model.complete({
      system: "s",
      parts: [{ type: "text", text: "t" }],
      temperature: 0.3,
      maxTokens: 50,
    });
    expect(res).toEqual({ text: "ab" });
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(calls[0]?.body).toMatchObject({ temperature: 0.3, max_tokens: 50 });
    expect(calls[0]?.body).not.toHaveProperty("response_format");
    expect(new Headers(calls[0]?.init.headers).has("authorization")).toBe(false);
  });

  it("retries network errors, 429 and 5xx", async () => {
    const { fetch, calls } = fakeFetch([
      new TypeError("fetch failed"),
      new Response("busy", { status: 429 }),
      ok("fine"),
    ]);
    const model = createOpenAiCompatibleModel({ model: "m", fetch, retryDelayMs: 0 });
    expect((await model.complete({ system: "s", parts: [] })).text).toBe("fine");
    expect(calls).toHaveLength(3);
  });

  it("gives up after the configured retries", async () => {
    const { fetch, calls } = fakeFetch([
      new Response("down", { status: 503 }),
      new Response("down", { status: 503 }),
    ]);
    const model = createOpenAiCompatibleModel({ model: "m", fetch, retries: 1, retryDelayMs: 0 });
    await expect(model.complete({ system: "s", parts: [] })).rejects.toThrow(
      "openai-compatible HTTP 503: down",
    );
    expect(calls).toHaveLength(2);
  });

  it("drops response_format when the server does not support it", async () => {
    const { fetch, calls } = fakeFetch([
      new Response('{"error":"unsupported response_format type json_schema"}', { status: 400 }),
      ok("{}"),
    ]);
    const model = createOpenAiCompatibleModel({ model: "m", fetch, retries: 0 });
    expect((await model.complete({ system: "s", parts: [], responseSchema: { type: "object" } })).text).toBe(
      "{}",
    );
    expect(calls[0]?.body).toHaveProperty("response_format");
    expect(calls[1]?.body).not.toHaveProperty("response_format");
  });

  const bad = (message: string) => new Response(JSON.stringify({ error: { message } }), { status: 400 });

  it("leaves out what a reasoning model rejects, and does not send it again", async () => {
    const { fetch, calls } = fakeFetch([
      bad(
        "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
      ),
      bad(
        "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.",
      ),
      ok("{}"),
      ok("{}"),
    ]);
    const model = createOpenAiCompatibleModel({ model: "gpt-6", fetch, retries: 0 });
    const ask = () =>
      model.complete({ system: "s", parts: [], temperature: 0, responseSchema: { type: "object" } });
    await ask();
    await ask();
    expect(calls.map(({ body }) => [body.temperature, body.max_tokens])).toEqual([
      [0, 1024],
      [0, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ]);
    expect(calls[3]?.body).toHaveProperty("response_format");
  });

  it("lets requests that were already on their way try again too", async () => {
    const fetch = (async (_url: unknown, init?: RequestInit) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return "temperature" in JSON.parse(String(init?.body)) ? bad("temperature is not supported") : ok("{}");
    }) as typeof globalThis.fetch;
    const model = createOpenAiCompatibleModel({ model: "m", fetch, retries: 0 });
    const ask = () => model.complete({ system: "s", parts: [], temperature: 0 });
    expect(await Promise.all([ask(), ask(), ask()])).toHaveLength(3);
  });

  it("always sends the temperature that the user chose, and shows the error when it is rejected", async () => {
    const { fetch, calls } = fakeFetch([ok("{}"), bad("temperature is not supported")]);
    const model = createOpenAiCompatibleModel({ model: "m", temperature: 0.4, fetch, retries: 0 });
    expect(model.temperature).toBe(0.4);
    await model.complete({ system: "s", parts: [], temperature: 0 });
    expect(calls[0]?.body.temperature).toBe(0.4);
    await expect(model.complete({ system: "s", parts: [] })).rejects.toThrow(/HTTP 400.*temperature/);
  });

  it("does not retry other client errors", async () => {
    const { fetch, calls } = fakeFetch([new Response("bad key", { status: 401 })]);
    const model = createOpenAiCompatibleModel({ model: "m", fetch, retryDelayMs: 0 });
    await expect(model.complete({ system: "s", parts: [] })).rejects.toThrow(
      "openai-compatible HTTP 401: bad key",
    );
    expect(calls).toHaveLength(1);
  });

  it("rejects empty answers", async () => {
    const { fetch } = fakeFetch([
      new Response(JSON.stringify({ choices: [{ message: { content: "" } }] }), { status: 200 }),
    ]);
    const model = createOpenAiCompatibleModel({ model: "m", fetch });
    await expect(model.complete({ system: "s", parts: [] })).rejects.toThrow(
      "openai-compatible: empty response",
    );
  });

  it("passes an abort signal and stops when the caller aborts", async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const fetch = (async (_url: unknown, init?: RequestInit) => {
      seen = init?.signal ?? undefined;
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    }) as typeof globalThis.fetch;
    const model = createOpenAiCompatibleModel({ model: "m", fetch, retryDelayMs: 0 });
    await expect(model.complete({ system: "s", parts: [], signal: controller.signal })).rejects.toThrow();
    expect(seen).toBeInstanceOf(AbortSignal);
  });
});
