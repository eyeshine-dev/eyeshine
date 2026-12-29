import { describe, expect, it } from "vitest";
import type { AiAnswer } from "../core/schema/ai";
import { compare } from "../engine/compare";
import { renderDiff } from "../engine/diff-image";
import { createImage } from "../engine/image";
import type { RgbaImage } from "../engine/types";
import type { VerdictCache } from "./cache";
import { cropEvidence } from "./evidence";
import { regionPrompt, systemPrompt } from "./prompts";
import { type TryRuleInput, tryAiRule } from "./try-rule";
import type { VisionModel, VisionRequest } from "./types";

const comparison = { threshold: 0.1, includeAA: false, maxDiffRatio: 0, clusterMergeDistance: 8 };

/** 200x100 white image with a black square at (x, y) of size s (image pixels). */
function withSquare(x: number, y: number, s: number): RgbaImage {
  const image = createImage(200, 100);
  for (let j = y; j < y + s; j++) {
    for (let i = x; i < x + s; i++) {
      const o = (j * 200 + i) * 4;
      image.data[o] = 0;
      image.data[o + 1] = 0;
      image.data[o + 2] = 0;
    }
  }
  return image;
}

function fakeModel(answer: AiAnswer | Error): VisionModel & { requests: VisionRequest[] } {
  const requests: VisionRequest[] = [];
  return {
    provider: "fake",
    model: "fake-vision",
    requests,
    async complete(request) {
      requests.push(request);
      if (answer instanceof Error) throw answer;
      return { text: JSON.stringify(answer) };
    },
  };
}

function memoryCache(): VerdictCache & { size(): number } {
  const map = new Map<string, AiAnswer>();
  return {
    size: () => map.size,
    async get(key) {
      const answer = map.get(key);
      return answer
        ? {
            version: 1 as const,
            key,
            answer,
            provider: "fake",
            model: "fake-vision",
            createdAt: "2026-12-14T00:00:00.000Z",
          }
        : null;
    },
    async set(entry) {
      map.set(entry.key, entry.answer);
    },
  };
}

const baseline = withSquare(20, 20, 10);
const actual = withSquare(24, 20, 10);
const ok: AiAnswer = {
  equivalent: true,
  category: "dynamic-content",
  confidence: 0.92,
  explanation: "The square moved.",
};

function input(extra: Partial<TryRuleInput> = {}): TryRuleInput {
  return {
    baseline,
    actual,
    dpr: 2,
    rule: {
      name: "square",
      rect: { x: 5, y: 5, width: 20, height: 15 },
      prompt: "The square may move sideways.",
    },
    comparison,
    model: fakeModel(ok),
    language: "en",
    minConfidence: 0.7,
    ...extra,
  };
}

describe("tryAiRule", () => {
  it("asks the model with the runner's prompt and evidence", async () => {
    const model = fakeModel(ok);
    const result = await tryAiRule(input({ model }));
    expect(result).toMatchObject({
      outcome: "accepted",
      message: "AI accepts the change (confidence 0.92): The square moved.",
      rect: { x: 10, y: 10, width: 40, height: 30 },
    });
    expect(result.diffPixels).toBeGreaterThan(0);
    expect(result.verdict).toMatchObject({
      kind: "region",
      target: { type: "region", index: 0 },
      cached: false,
    });

    const prompt = regionPrompt({ label: '"square"', rule: "The square may move sideways." });
    expect(result.prompt).toBe(prompt);
    expect(model.requests).toHaveLength(1);
    const request = model.requests[0] as VisionRequest;
    expect(request.system).toBe(systemPrompt("en"));
    expect(request.parts[0]).toEqual({ type: "text", text: prompt });
    const cmp = compare(
      baseline,
      actual,
      [{ index: 0, kind: "ai", rect: { x: 10, y: 10, width: 40, height: 30 } }],
      comparison,
    );
    const expected = cropEvidence(
      {
        baseline,
        actual,
        diff: renderDiff(actual, cmp.mask ?? { width: 0, height: 0, data: new Uint8Array() }),
      },
      { x: 10, y: 10, width: 40, height: 30 },
      'Region "square"',
    );
    expect(request.parts.slice(1)).toEqual(expected);
  });

  it("labels an unnamed region #0 and applies padding", async () => {
    const model = fakeModel(ok);
    const result = await tryAiRule(
      input({ model, rule: { rect: { x: 5, y: 5, width: 20, height: 15 }, padding: 2, prompt: "Rule" } }),
    );
    expect(result.rect).toEqual({ x: 6, y: 6, width: 48, height: 38 });
    expect(result.prompt).toBe(regionPrompt({ label: "#0", rule: "Rule" }));
    expect(model.requests[0]?.parts[1]).toMatchObject({ label: "Region #0 — baseline" });
  });

  it("classifies rejected, unsure and failed answers", async () => {
    const rejected = await tryAiRule(
      input({
        model: fakeModel({ ...ok, equivalent: false, confidence: 0.81, explanation: "It is a new square." }),
      }),
    );
    expect(rejected).toMatchObject({
      outcome: "rejected",
      message: "AI rejects the change (confidence 0.81): It is a new square.",
    });
    const unsure = await tryAiRule(input({ model: fakeModel({ ...ok, confidence: 0.4 }) }));
    expect(unsure).toMatchObject({
      outcome: "unsure",
      message: "AI is not confident enough (0.40 < 0.70): The square moved.",
    });
    const failed = await tryAiRule(input({ model: fakeModel(new Error("connection refused")) }));
    expect(failed).toMatchObject({ outcome: "error", message: "AI request failed: connection refused" });
    expect(failed.verdict?.error).toBe("connection refused");
  });

  it("does not ask the model when nothing changed inside the region", async () => {
    const model = fakeModel(ok);
    const result = await tryAiRule(
      input({
        model,
        rule: { name: "corner", rect: { x: 60, y: 30, width: 20, height: 10 }, prompt: "Anything" },
      }),
    );
    expect(result).toEqual({
      outcome: "no-change",
      message: "No pixel changed inside this region: it passes without asking the AI.",
      diffPixels: 0,
      rect: { x: 120, y: 60, width: 40, height: 20 },
    });
    expect(model.requests).toHaveLength(0);
  });

  it("refuses regions outside the capture and different sizes", async () => {
    expect(
      await tryAiRule(input({ rule: { rect: { x: 300, y: 5, width: 20, height: 15 }, prompt: "Rule" } })),
    ).toEqual({ outcome: "error", message: "The region is outside the capture.", diffPixels: 0, rect: null });
    const model = fakeModel(ok);
    expect(await tryAiRule(input({ model, actual: createImage(200, 120) }))).toEqual({
      outcome: "error",
      message: "The baseline (200x100) and the capture (200x120) differ in size: AI regions are not judged.",
      diffPixels: 0,
      rect: null,
    });
    expect(model.requests).toHaveLength(0);
  });

  it("answers a second identical try from the verdict cache", async () => {
    const cache = memoryCache();
    const model = fakeModel(ok);
    const first = await tryAiRule(input({ model, cache }));
    const second = await tryAiRule(input({ model, cache }));
    expect(first.verdict?.cached).toBe(false);
    expect(second.verdict?.cached).toBe(true);
    expect(second.outcome).toBe("accepted");
    expect(model.requests).toHaveLength(1);
    expect(cache.size()).toBe(1);
  });
});
