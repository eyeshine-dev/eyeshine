import { describe, expect, it } from "vitest";
import { type EvalCase, type EvalOutcome, formatEvalTable, scoreEval } from "./eval";

const cases: EvalCase[] = [
  { id: "clock", expected: "equivalent" },
  { id: "promo", expected: "equivalent" },
  { id: "price", expected: "different" },
  { id: "logo", expected: "different" },
];

const out = (caseId: string, model: string, answer: EvalOutcome["answer"], latencyMs = 100): EvalOutcome => ({
  caseId,
  model,
  answer,
  latencyMs,
});

describe("scoreEval", () => {
  it("counts every outcome class per model", () => {
    const outcomes = [
      out("clock", "a", { equivalent: true, confidence: 0.9 }, 100),
      out("promo", "a", { equivalent: true, confidence: 0.5 }, 200), // below minConfidence → false reject
      out("price", "a", { equivalent: true, confidence: 0.95 }, 300), // false rescue
      out("logo", "a", null, 401), // error
    ];
    const [m] = scoreEval(cases, outcomes, 0.7);
    expect(m).toEqual({
      model: "a",
      total: 4,
      answered: 3,
      errors: 1,
      truePasses: 1,
      falseRejects: 1,
      trueRejects: 0,
      falseRescues: 1,
      differentAnswered: 1,
      accuracy: 1 / 3,
      falseRescueRate: 1,
      meanLatencyMs: 250,
    });
  });

  it("treats confidence equal to the threshold as accepted", () => {
    const [m] = scoreEval(cases, [out("clock", "a", { equivalent: true, confidence: 0.7 })], 0.7);
    expect(m?.truePasses).toBe(1);
  });

  it("sorts by false-rescue rate, then accuracy, then name", () => {
    const outcomes = [
      // b: safe but less accurate
      out("price", "b", { equivalent: false, confidence: 0.9 }),
      out("clock", "b", { equivalent: false, confidence: 0.9 }),
      // c: safe and accurate
      out("price", "c", { equivalent: false, confidence: 0.9 }),
      out("clock", "c", { equivalent: true, confidence: 0.9 }),
      // a: unsafe
      out("price", "a", { equivalent: true, confidence: 0.9 }),
      out("clock", "a", { equivalent: true, confidence: 0.9 }),
      // d: identical to c
      out("price", "d", { equivalent: false, confidence: 0.9 }),
      out("clock", "d", { equivalent: true, confidence: 0.9 }),
    ];
    expect(scoreEval(cases, outcomes, 0.7).map((m) => m.model)).toEqual(["c", "d", "b", "a"]);
  });

  it("returns zeros when nothing was answered", () => {
    const [m] = scoreEval(cases, [out("clock", "a", null, 0)], 0.5);
    expect(m).toMatchObject({ answered: 0, errors: 1, accuracy: 0, falseRescueRate: 0, meanLatencyMs: 0 });
    expect(scoreEval(cases, [], 0.5)).toEqual([]);
  });

  it("rejects unknown cases and invalid thresholds", () => {
    expect(() => scoreEval(cases, [out("nope", "a", null)], 0.5)).toThrow(TypeError);
    expect(() => scoreEval(cases, [out("nope", "a", null)], 0.5)).toThrow("Unknown eval case: nope");
    expect(() => scoreEval(cases, [], 1.5)).toThrow(RangeError);
    expect(() => scoreEval(cases, [], -0.1)).toThrow(RangeError);
  });
});

describe("formatEvalTable", () => {
  it("renders a markdown table", () => {
    const metrics = scoreEval(
      cases,
      [
        out("clock", "openai-compatible/qwen|vl", { equivalent: true, confidence: 0.9 }, 1000),
        out("price", "openai-compatible/qwen|vl", { equivalent: false, confidence: 0.9 }, 2001),
        out("logo", "openai-compatible/qwen|vl", { equivalent: false, confidence: 0.9 }, 3000),
      ],
      0.7,
    );
    expect(formatEvalTable(metrics)).toBe(
      [
        "| Model | Accuracy | False rescues | False rejects | Errors | Mean latency |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
        "| openai-compatible/qwen\\|vl | 100.0% | 0.0% (0/2) | 0 | 0 | 2000 ms |",
      ].join("\n"),
    );
  });

  it("renders only the header for no metrics", () => {
    expect(formatEvalTable([]).split("\n")).toHaveLength(2);
  });
});
