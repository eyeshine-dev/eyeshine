import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createVerdictCache } from "./cache";
import { accepts, createLimiter, judge } from "./judge";
import { AI_ANSWER_JSON_SCHEMA } from "./prompts";
import type { VisionModel, VisionRequest } from "./types";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eyeshine-judge-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function fakeModel(reply: string | Error): VisionModel & { requests: VisionRequest[] } {
  const requests: VisionRequest[] = [];
  return {
    provider: "fake",
    model: "vision-1",
    requests,
    async complete(request) {
      requests.push(request);
      if (reply instanceof Error) throw reply;
      return { text: reply };
    },
  };
}

let clock = 0;
const now = () => {
  clock += 125;
  return clock;
};

const png = new Uint8Array([1, 2, 3]);
const request = {
  kind: "region" as const,
  target: { type: "region" as const, index: 2 },
  system: "sys",
  prompt: "Judge the clock",
  evidence: [{ type: "image" as const, png, label: "Region — actual" }],
};

describe("judge", () => {
  it("asks the model and returns a verdict", async () => {
    const model = fakeModel(
      '```json\n{"equivalent": true, "category": "dynamic-content", "confidence": 0.9, "explanation": "Time changed"}\n```',
    );
    const { verdict, answer } = await judge({ model, now }, request);
    expect(answer).toEqual({
      equivalent: true,
      category: "dynamic-content",
      confidence: 0.9,
      explanation: "Time changed",
    });
    expect(verdict).toMatchObject({
      kind: "region",
      target: { type: "region", index: 2 },
      equivalent: true,
      category: "dynamic-content",
      confidence: 0.9,
      provider: "fake",
      model: "vision-1",
      cached: false,
      latencyMs: 125,
    });
    expect(verdict.cacheKey).toMatch(/^[0-9a-f]{64}$/);
    const sent = model.requests[0];
    expect(sent?.system).toBe("sys");
    expect(sent?.parts[0]).toEqual({ type: "text", text: "Judge the clock" });
    expect(sent?.parts[1]).toEqual(request.evidence[0]);
    expect(sent?.responseSchema).toBe(AI_ANSWER_JSON_SCHEMA);
    expect(sent?.temperature).toBe(0);
  });

  it("serves repeated evidence from the cache", async () => {
    const cache = createVerdictCache(dir);
    const model = fakeModel(
      '{"equivalent": false, "category": "content-change", "confidence": 0.8, "explanation": "Price"}',
    );
    const first = await judge({ model, cache, now }, request);
    const second = await judge({ model, cache, now }, request);
    expect(model.requests).toHaveLength(1);
    expect(second.verdict).toMatchObject({
      cached: true,
      equivalent: false,
      cacheKey: first.verdict.cacheKey,
    });
    expect(second.verdict).not.toHaveProperty("latencyMs");
    const otherPrompt = await judge({ model, cache, now }, { ...request, prompt: "Judge the date" });
    expect(otherPrompt.verdict.cached).toBe(false);
    expect(model.requests).toHaveLength(2);
  });

  it("names the model that answered when the provider chose it, also from the cache", async () => {
    const cache = createVerdictCache(dir);
    const complete = async () => ({
      text: '{"equivalent": true, "category": "rendering-noise", "confidence": 0.9, "explanation": "Noise"}',
      model: "chosen-one",
    });
    const model = { provider: "github-copilot", model: "auto", complete };
    const first = await judge({ model, cache, now }, request);
    const again = await judge({ model, cache, now }, request);
    expect([first.verdict.model, first.verdict.cached]).toEqual(["chosen-one", false]);
    expect([again.verdict.model, again.verdict.cached]).toEqual(["chosen-one", true]);
  });

  it("finds an answer by what is judged, whatever the context in the images", async () => {
    const cache = createVerdictCache(dir);
    const model = fakeModel(
      '{"equivalent": true, "category": "rendering-noise", "confidence": 0.9, "explanation": "Noise"}',
    );
    const keyed = { ...request, evidenceKey: "k1" };
    const otherImage = [{ type: "image" as const, png: new Uint8Array([9]), label: "Region — actual" }];
    await judge({ model, cache, now }, keyed);
    expect(model.requests[0]?.evidenceKey).toBe("k1");
    expect((await judge({ model, cache, now }, { ...keyed, evidence: otherImage })).verdict.cached).toBe(
      true,
    );
    expect((await judge({ model, cache, now }, { ...keyed, evidenceKey: "k2" })).verdict.cached).toBe(false);
  });

  it("turns failures and invalid answers into error verdicts", async () => {
    const down = await judge(
      { model: fakeModel(new Error("openai-compatible HTTP 503: down")), now },
      request,
    );
    expect(down.answer).toBeNull();
    expect(down.verdict).toMatchObject({ error: "openai-compatible HTTP 503: down", cached: false });
    expect(down.verdict.explanation).toBe("AI request failed: openai-compatible HTTP 503: down");
    expect(down.verdict).not.toHaveProperty("equivalent");

    const garbage = await judge({ model: fakeModel("I think it is fine"), now }, request);
    expect(garbage.answer).toBeNull();
    expect(garbage.verdict.error).toMatch(/^SyntaxError: /);
  });

  it("does not cache failures", async () => {
    const cache = createVerdictCache(dir);
    await judge({ model: fakeModel(new Error("boom")), cache, now }, request);
    const ok = fakeModel('{"equivalent": true, "category": "other", "confidence": 1, "explanation": "ok"}');
    expect((await judge({ model: ok, cache, now }, request)).verdict.cached).toBe(false);
  });
});

describe("accepts", () => {
  const answer = { equivalent: true, category: "other" as const, confidence: 0.7, explanation: "x" };
  it("requires equivalence and enough confidence", () => {
    expect(accepts(answer, 0.7)).toBe(true);
    expect(accepts(answer, 0.71)).toBe(false);
    expect(accepts({ ...answer, equivalent: false }, 0)).toBe(false);
    expect(accepts(null, 0)).toBe(false);
  });
});

describe("createLimiter", () => {
  it("never runs more than the limit and keeps order", async () => {
    const limit = createLimiter(2);
    let running = 0;
    let peak = 0;
    const started: number[] = [];
    const task = (i: number) => async () => {
      started.push(i);
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return i * 10;
    };
    const results = await Promise.all([0, 1, 2, 3, 4].map((i) => limit(task(i))));
    expect(results).toEqual([0, 10, 20, 30, 40]);
    expect(peak).toBe(2);
    expect(started).toEqual([0, 1, 2, 3, 4]);
  });

  it("propagates rejections and keeps going", async () => {
    const limit = createLimiter(1);
    await expect(limit(async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(await limit(async () => 1)).toBe(1);
    expect(() => createLimiter(0)).toThrow(RangeError);
  });
});
