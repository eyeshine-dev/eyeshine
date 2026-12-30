// biome-ignore-all lint/suspicious/noTemplateCurlyInString: `${NAME}` is the configuration syntax under test
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AiProviderSchema } from "../core/schema/config";
import { createVisionModel, expandEnv } from "./model";

type Call = { url: string; headers: Headers; body: Record<string, unknown> };

function fakeFetch(answer: unknown): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body ?? "{}")),
    });
    return new Response(JSON.stringify(answer), { status: 200 });
  }) as typeof fetch;
  return { fetch: fn, calls };
}

const openAiAnswer = { choices: [{ message: { content: '{"ok":true}' } }] };
const anthropicAnswer = { content: [{ type: "text", text: '{"ok":true}' }] };
const geminiAnswer = { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] };
const request = { system: "s", parts: [{ type: "text" as const, text: "t" }] };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eyeshine-model-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("expandEnv", () => {
  it("replaces references and reports missing variables", () => {
    expect(expandEnv("a-${X}-${Y_2}", { X: "1", Y_2: "2" }, "test")).toBe("a-1-2");
    expect(expandEnv("plain", {}, "test")).toBe("plain");
    expect(() => expandEnv("${NOPE}", {}, "the header")).toThrow(
      "Environment variable NOPE is not set (needed by the header)",
    );
    expect(() => expandEnv("${EMPTY}", { EMPTY: "" }, "x")).toThrow(/EMPTY is not set/);
  });
});

describe("createVisionModel", () => {
  it("passes the temperature on, and only when the user chose one", () => {
    const at = (extra: object) =>
      createVisionModel(
        AiProviderSchema.parse({ type: "openai-compatible", baseURL: "http://x/v1", model: "m", ...extra }),
        { env: {}, rootDir: dir },
      );
    expect(at({ temperature: 0.3 }).temperature).toBe(0.3);
    expect(at({ temperature: 0 }).temperature).toBe(0);
    expect(at({})).not.toHaveProperty("temperature");
    expect(() => at({ temperature: 3 })).toThrow();
    expect(() => AiProviderSchema.parse({ type: "github-copilot", model: "auto", temperature: 0 })).toThrow(
      "GitHub Copilot has no temperature setting: remove it",
    );
  });

  it("builds a GitHub Copilot model, which needs no key", () => {
    const provider = AiProviderSchema.parse({ type: "github-copilot", model: "c" });
    const model = createVisionModel(provider, { env: {}, rootDir: dir });
    expect([model.provider, model.model]).toEqual(["github-copilot", "c"]);
  });

  it("builds an OpenAI-compatible model with key and expanded headers", async () => {
    const { fetch, calls } = fakeFetch(openAiAnswer);
    const provider = AiProviderSchema.parse({
      type: "openai-compatible",
      baseURL: "http://localhost:8080/v1",
      model: "qwen",
      apiKeyEnv: "LLM_KEY",
      headers: { "x-tenant": "${TENANT}-1" },
    });
    const model = createVisionModel(provider, { env: { LLM_KEY: "k", TENANT: "t" }, rootDir: dir, fetch });
    expect([model.provider, model.model]).toEqual(["openai-compatible", "qwen"]);
    expect((await model.complete(request)).text).toBe('{"ok":true}');
    expect(calls[0]?.url).toBe("http://localhost:8080/v1/chat/completions");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer k");
    expect(calls[0]?.headers.get("x-tenant")).toBe("t-1");
  });

  it("does not require a key for OpenAI-compatible servers without apiKeyEnv", async () => {
    const { fetch, calls } = fakeFetch(openAiAnswer);
    const provider = AiProviderSchema.parse({
      type: "openai-compatible",
      baseURL: "http://localhost:11434/v1",
      model: "m",
    });
    await createVisionModel(provider, { env: {}, rootDir: dir, fetch }).complete(request);
    expect(calls[0]?.headers.has("authorization")).toBe(false);
  });

  it("requires the configured keys", () => {
    const openai = AiProviderSchema.parse({
      type: "openai-compatible",
      baseURL: "http://x/v1",
      model: "m",
      apiKeyEnv: "K",
    });
    expect(() => createVisionModel(openai, { env: {}, rootDir: dir })).toThrow(
      "Environment variable K is not set (needed by the openai-compatible provider)",
    );
    const anthropic = AiProviderSchema.parse({ type: "anthropic", model: "c" });
    expect(() => createVisionModel(anthropic, { env: {}, rootDir: dir })).toThrow(
      "Environment variable ANTHROPIC_API_KEY is not set (needed by the anthropic provider)",
    );
    const copilot = AiProviderSchema.parse({ type: "github-copilot", model: "c", apiKeyEnv: "COPILOT_KEY" });
    expect(() => createVisionModel(copilot, { env: {}, rootDir: dir })).toThrow(
      "Environment variable COPILOT_KEY is not set (needed by the github-copilot provider)",
    );
    const gemini = AiProviderSchema.parse({ type: "gemini", model: "g" });
    expect(() => createVisionModel(gemini, { env: { GEMINI_API_KEY: "" }, rootDir: dir })).toThrow(
      "Environment variable GEMINI_API_KEY is not set (needed by the gemini provider)",
    );
  });

  it("builds Anthropic and Gemini models", async () => {
    const a = fakeFetch(anthropicAnswer);
    const anthropic = AiProviderSchema.parse({ type: "anthropic", model: "c", baseURL: "http://proxy" });
    const am = createVisionModel(anthropic, {
      env: { ANTHROPIC_API_KEY: "ak" },
      rootDir: dir,
      fetch: a.fetch,
    });
    expect([am.provider, am.model]).toEqual(["anthropic", "c"]);
    await am.complete(request);
    expect(a.calls[0]?.url).toBe("http://proxy/v1/messages");
    expect(a.calls[0]?.headers.get("x-api-key")).toBe("ak");

    const g = fakeFetch(geminiAnswer);
    const gemini = AiProviderSchema.parse({ type: "gemini", model: "g", apiKeyEnv: "MY_GEMINI" });
    const gm = createVisionModel(gemini, { env: { MY_GEMINI: "gk" }, rootDir: dir, fetch: g.fetch });
    await gm.complete(request);
    expect(g.calls[0]?.headers.get("x-goog-api-key")).toBe("gk");
  });

  it("replays from a cassette directory relative to rootDir without needing keys", async () => {
    const provider = AiProviderSchema.parse({
      type: "replay",
      cassetteDir: "cassettes",
      record: { type: "anthropic", model: "c" },
    });
    const model = createVisionModel(provider, { env: { CI: "true" }, rootDir: dir });
    expect([model.provider, model.model]).toEqual(["replay", "replay"]);
    // Messages name the configured directory, not this machine's absolute path (they end up in reports).
    await expect(model.complete(request)).rejects.toThrow(/ in cassettes$/);
  });

  it("records locally and only replays on CI, unless told otherwise", () => {
    const record = {
      type: "openai-compatible",
      baseURL: "http://localhost:11434/v1",
      model: "local",
    } as const;
    const modelOf = (config: object, env: Record<string, string>) =>
      createVisionModel(AiProviderSchema.parse({ type: "replay", record, ...config }), { env, rootDir: dir })
        .model;
    // Only a provider that can record builds the live model, and then it has its name.
    expect(modelOf({}, {})).toBe("local");
    expect(modelOf({}, { CI: "true" })).toBe("replay");
    expect(modelOf({ mode: "replay" }, {})).toBe("replay");
    expect(modelOf({ mode: "auto" }, { CI: "true" })).toBe("local");
    expect(modelOf({}, { CI: "true", EYESHINE_AI_REPLAY: "auto" })).toBe("local");
  });

  it("records through the live provider when EYESHINE_AI_REPLAY asks for it", async () => {
    const text = '{"equivalent":true,"category":"other","confidence":0.9,"explanation":"ok"}';
    const { fetch, calls } = fakeFetch({ content: [{ type: "text", text }] });
    const provider = AiProviderSchema.parse({
      type: "replay",
      cassetteDir: "cassettes",
      record: { type: "anthropic", model: "c" },
    });
    const env = { EYESHINE_AI_REPLAY: "auto", ANTHROPIC_API_KEY: "ak" };
    const model = createVisionModel(provider, { env, rootDir: dir, fetch });
    expect(model.model).toBe("c");
    await model.complete(request);
    await model.complete(request);
    expect(calls).toHaveLength(1);
    expect(await readdir(join(dir, "cassettes"))).toHaveLength(1);
  });

  it("validates the replay mode", () => {
    const provider = AiProviderSchema.parse({ type: "replay", cassetteDir: "c" });
    expect(() =>
      createVisionModel(provider, { env: { EYESHINE_AI_REPLAY: "sometimes" }, rootDir: dir }),
    ).toThrow("EYESHINE_AI_REPLAY must be replay, record or auto");
    expect(() =>
      createVisionModel(provider, { env: { EYESHINE_AI_REPLAY: "record" }, rootDir: dir }),
    ).toThrow(TypeError);
    const recordMode = AiProviderSchema.parse({ type: "replay", cassetteDir: "c", mode: "record" });
    expect(() => createVisionModel(recordMode, { env: {}, rootDir: dir })).toThrow(TypeError);
  });
});
