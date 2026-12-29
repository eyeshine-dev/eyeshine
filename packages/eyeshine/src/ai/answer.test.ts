import { describe, expect, it } from "vitest";
import { extractJson, parseAiAnswer } from "./answer";

describe("extractJson", () => {
  it("parses plain JSON", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("uses the first fenced block", () => {
    expect(extractJson('Sure!\n```json\n{"a": 2}\n```\nand ```{"a":3}```')).toEqual({ a: 2 });
    expect(extractJson('```\n{"b": true}\n```')).toEqual({ b: true });
  });

  it("finds an object surrounded by text", () => {
    expect(extractJson('The answer is {"x": {"y": [1, 2]}} — hope it helps.')).toEqual({ x: { y: [1, 2] } });
  });

  it("ignores braces inside strings", () => {
    expect(extractJson('note: {"text": "a } b { c \\" }"} trailing }')).toEqual({ text: 'a } b { c " }' });
  });

  it("removes reasoning blocks first", () => {
    expect(extractJson('<think>maybe {"wrong": 1}\nhmm</think>\n{"right": 1}')).toEqual({ right: 1 });
  });

  it.each(["", "no json here", "{ broken", "```json\nnot json\n```"])("throws SyntaxError for %j", (text) => {
    expect(() => extractJson(text)).toThrow(SyntaxError);
  });
});

describe("parseAiAnswer", () => {
  it("accepts a well-formed answer", () => {
    expect(
      parseAiAnswer(
        '{"equivalent": true, "category": "dynamic-content", "confidence": 0.9, "explanation": " Only the clock changed. "}',
      ),
    ).toEqual({
      equivalent: true,
      category: "dynamic-content",
      confidence: 0.9,
      explanation: "Only the clock changed.",
    });
  });

  it("normalises common quirks", () => {
    expect(
      parseAiAnswer(
        '{"equivalent": "FALSE", "category": "banana", "confidence": "85", "reason": "Price changed"}',
      ),
    ).toEqual({
      equivalent: false,
      category: "other",
      confidence: 0.85,
      explanation: "Price changed",
    });
  });

  it("falls back to legacy success keys and a default confidence", () => {
    expect(parseAiAnswer('{"success": "true", "reasoning": "Same layout"}')).toEqual({
      equivalent: true,
      category: "other",
      confidence: 0.5,
      explanation: "Same layout",
    });
    expect(parseAiAnswer('{"passed": false, "explanation": "x"}').equivalent).toBe(false);
  });

  it("keeps confidences of exactly 1 and cuts long explanations", () => {
    const answer = parseAiAnswer(
      JSON.stringify({ equivalent: true, confidence: 1, explanation: "e".repeat(2000) }),
    );
    expect(answer.confidence).toBe(1);
    expect(answer.explanation.length).toBe(1500);
  });

  it("rejects answers without a verdict or explanation", () => {
    expect(() => parseAiAnswer('{"confidence": 0.9, "explanation": "x"}')).toThrow();
    expect(() => parseAiAnswer('{"equivalent": true}')).toThrow();
    expect(() => parseAiAnswer('{"equivalent": true, "confidence": 250, "explanation": "x"}')).toThrow();
  });
});
