import { describe, expect, it } from "vitest";
import { AiAnswerSchema } from "../core/schema/ai";
import {
  AI_ANSWER_JSON_SCHEMA,
  explainPrompt,
  languageName,
  regionPrompt,
  rescuePrompt,
  systemPrompt,
} from "./prompts";

describe("prompts", () => {
  it("names languages for the explanation", () => {
    expect(languageName("en")).toBe("English");
    expect(languageName("es-ES")).toBe("Spanish (es-ES)");
    expect(languageName("eo")).toBe("eo");
    expect(systemPrompt("es")).toContain("in Spanish");
  });

  it("lists every category and the answer shape in the system prompt", () => {
    const text = systemPrompt("en");
    for (const key of [
      "equivalent",
      "category",
      "confidence",
      "explanation",
      "rendering-noise",
      "layout-change",
    ]) {
      expect(text).toContain(key);
    }
  });

  it("quotes the author's rule and states both outcomes", () => {
    const text = regionPrompt({ label: '"clock"', rule: "  The time may change.  " });
    expect(text).toContain('Judge the region "clock"');
    expect(text).toContain('"""\nThe time may change.\n"""');
    expect(text).toMatch(/equivalent = true/);
    expect(text).toMatch(/equivalent = false/);
  });

  it("gives the rescue the failure reasons and the rules that already passed", () => {
    const text = rescuePrompt({ reasons: "120 pixels differ", passedRules: ['ignore "ads"'], areas: 2 });
    expect(text).toContain("The pixel comparison failed: 120 pixels differ.");
    expect(text).toContain("2 changed area(s)");
    expect(text).toContain('- ignore "ads"');
    expect(text).toContain("test authors declare dynamic content with AI regions");
    expect(rescuePrompt({ reasons: "size changed", passedRules: [], areas: 0 })).toContain(
      "an overview of both",
    );
    expect(explainPrompt({ label: "area 1" })).toContain("area 1");
    const resized = rescuePrompt({
      reasons: "size",
      passedRules: [],
      areas: 0,
      sizeChange: { from: "480x459", to: "480x479" },
    });
    expect(resized).toContain("changed size from 480x459 to 480x479");
    expect(rescuePrompt({ reasons: "x", passedRules: [], areas: 1 })).not.toContain("changed size");
  });

  it("exposes the answer JSON schema", () => {
    expect(AI_ANSWER_JSON_SCHEMA).toMatchObject({
      type: "object",
      required: expect.arrayContaining(["equivalent", "confidence"]),
    });
    expect(
      AiAnswerSchema.safeParse({ equivalent: true, category: "other", confidence: 1, explanation: "x" })
        .success,
    ).toBe(true);
  });
});
