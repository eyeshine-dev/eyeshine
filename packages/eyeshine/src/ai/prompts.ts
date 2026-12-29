// Prompts of the AI layer. Every prompt asks for exactly one JSON object matching AiAnswerSchema.
// Prompts are written in English (vision models follow English instructions best); explanations are requested in the
// configured language.
import { z } from "zod";
import { AiAnswerSchema, DiffCategorySchema } from "../core/schema/ai";

/** JSON Schema of the answer, sent to providers that support structured output. */
export const AI_ANSWER_JSON_SCHEMA: Record<string, unknown> = z.toJSONSchema(AiAnswerSchema) as Record<
  string,
  unknown
>;

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  es: "Spanish",
  fr: "French",
  de: "German",
  it: "Italian",
  pt: "Portuguese",
  nl: "Dutch",
  ca: "Catalan",
  ja: "Japanese",
  zh: "Chinese",
};

/** Human-readable name of a BCP-47 tag for the prompt ("es-ES" → "Spanish (es-ES)"); unknown tags are used as is. */
export function languageName(tag: string): string {
  const base = tag.toLowerCase().split("-")[0] ?? tag;
  const name = LANGUAGE_NAMES[base];
  if (!name) return tag;
  return tag.toLowerCase() === base ? name : `${name} (${tag})`;
}

/** System prompt shared by every AI request. */
export function systemPrompt(language: string): string {
  return [
    "You review visual regression test results.",
    "You receive images of a BASELINE screenshot (the approved version) and of an ACTUAL screenshot (the new version) of",
    "the same user interface, usually as crops of one area, sometimes with a DIFF image that highlights changed pixels.",
    "",
    "Decide whether the ACTUAL version is acceptable under the instructions of the request.",
    "Be strict: a test exists to catch regressions. Hiding a real regression is much worse than reporting noise.",
    "Changed text, prices, numbers or labels, missing or added elements, different colours, fonts or icons, and moved",
    "or resized elements are real changes unless the instructions explicitly allow them.",
    "",
    "Answer with ONE JSON object and nothing else:",
    "{",
    '  "equivalent": true or false,',
    `  "category": one of ${DiffCategorySchema.options.map((c) => `"${c}"`).join(", ")},`,
    '  "confidence": a number from 0 to 1 (how sure you are of "equivalent"),',
    `  "explanation": one or two short sentences in ${languageName(language)} naming the concrete change you see`,
    "}",
  ].join("\n");
}

/** Request for an AI region: the test author's rule decides what may change inside the region. */
export function regionPrompt(input: { label: string; rule: string }): string {
  return [
    `Judge the region ${input.label}. The images show this region with a little context around it.`,
    "Rule written by the test author for this region:",
    '"""',
    input.rule.trim(),
    '"""',
    "equivalent = true when every difference inside the region is allowed by the rule.",
    "equivalent = false when any difference breaks the rule or is not covered by it.",
  ].join("\n");
}

/**
 * Request to rescue a failing comparison: the AI may only accept differences a human reviewer would accept without
 * updating the baseline.
 */
export function rescuePrompt(input: {
  reasons: string;
  passedRules: readonly string[];
  areas: number;
  /** Set when the screenshot dimensions changed. */
  sizeChange?: { from: string; to: string };
}): string {
  const lines = [
    `The pixel comparison failed: ${input.reasons}.`,
    input.areas > 0
      ? `The images show the ${input.areas} changed area(s) (baseline, actual and diff for each) and an overview.`
      : "The images show an overview of both screenshots.",
  ];
  if (input.sizeChange) {
    lines.push(
      `The screenshot changed size from ${input.sizeChange.from} to ${input.sizeChange.to} pixels. A size change means`,
      "that something became bigger, smaller, was added or was removed (for example a different font size, spacing",
      "or text length). Compare sizes, font sizes and spacing carefully; accept only when the cause is clearly harmless",
      "dynamic content.",
    );
  }
  if (input.passedRules.length > 0) {
    lines.push("These region rules already passed and must not be judged again:");
    for (const rule of input.passedRules) lines.push(`- ${rule}`);
  }
  lines.push(
    "equivalent = true only when the actual screenshot looks the same to a person: the differences are limited to",
    "anti-aliasing, sub-pixel text positioning, or nearly identical shadows and gradients.",
    "equivalent = false for any visible change of text, numbers, dates, prices, colours, sizes, spacing, position or",
    "elements, even when it could be dynamic data: test authors declare dynamic content with AI regions.",
  );
  return lines.join("\n");
}

/** Request to explain one changed area. The answer never changes the result of the check. */
export function explainPrompt(input: { label: string }): string {
  return [
    `Explain what changed in ${input.label} between the baseline and the actual screenshot.`,
    "equivalent = true when the change looks harmless (noise or dynamic data), false when it looks like a real change.",
    "Choose the category that best describes the change.",
  ].join("\n");
}
