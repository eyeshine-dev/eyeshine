// Robust extraction of the JSON answer returned by vision models.
import { type AiAnswer, AiAnswerSchema, DiffCategorySchema } from "../core/schema/ai";

/**
 * Extracts and parses the first JSON object found in model output.
 * Steps, in order:
 * 1. remove every `<think>...</think>` block (reasoning traces, possibly multi-line);
 * 2. if a fenced block ```json ... ``` (or plain ``` ... ```) exists, use the content of the first one;
 * 3. otherwise take the substring from the first "{" to its matching "}" (brace matching that ignores braces inside
 *    JSON strings, honouring backslash escapes);
 * 4. JSON.parse it.
 * @throws {SyntaxError} when no JSON object can be found or parsed.
 */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, "");
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(cleaned);
  if (fenced !== null) {
    return JSON.parse(fenced[1] ?? "");
  }
  const start = cleaned.indexOf("{");
  if (start === -1) {
    throw new SyntaxError("No JSON object found");
  }
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i += 1) {
    const char = cleaned[i];
    if (char === undefined) {
      break;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString) {
      if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return JSON.parse(cleaned.slice(start, i + 1));
      }
    }
  }
  throw new SyntaxError("No JSON object found");
}

/** Accepts booleans and the strings "true"/"false" (any case); anything else is `undefined`. */
function toBool(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const lower = value.toLowerCase();
    if (lower === "true") {
      return true;
    }
    if (lower === "false") {
      return false;
    }
  }
  return undefined;
}

/**
 * Normalises a model-reported confidence: numeric strings become numbers, values in (1, 100] are treated as
 * percentages (÷ 100), a missing value becomes 0.5. Anything else is returned untouched so the schema rejects it.
 */
function normalizeConfidence(value: unknown): unknown {
  if (value === undefined) {
    return 0.5;
  }
  let num: number | undefined;
  if (typeof value === "number") {
    num = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    const parsed = Number(trimmed);
    if (trimmed !== "" && !Number.isNaN(parsed)) {
      num = parsed;
    }
  }
  if (num === undefined) {
    return value;
  }
  return num > 1 && num <= 100 ? num / 100 : num;
}

/**
 * Parses a model answer into an `AiAnswer`, tolerating common model quirks before validating with `AiAnswerSchema`:
 * - `equivalent` given as the strings "true"/"false" (any case) becomes a boolean; if missing, the keys `success`,
 *   `accepted`, `pass` or `passed` (boolean or "true"/"false") are used instead, in that order;
 * - `confidence` given as a string is parsed as a number; values in (1, 100] are treated as percentages (÷ 100);
 *   a missing confidence becomes 0.5;
 * - `category` missing or not one of the allowed categories becomes "other";
 * - `explanation` is trimmed; if missing, the keys `reason` or `reasoning` are used; it is cut to 1500 characters.
 * @throws {SyntaxError} from extractJson, or a ZodError when the normalised object is still invalid.
 */
export function parseAiAnswer(text: string): AiAnswer {
  const parsed = extractJson(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new SyntaxError("The parsed JSON answer is not an object");
  }
  const obj = parsed as Record<string, unknown>;
  const equivalent =
    toBool(obj.equivalent) ??
    toBool(obj.success) ??
    toBool(obj.accepted) ??
    toBool(obj.pass) ??
    toBool(obj.passed);
  const categoryResult = DiffCategorySchema.safeParse(obj.category);
  const explanationSource = [obj.explanation, obj.reason, obj.reasoning].find(
    (value): value is string => typeof value === "string",
  );
  return AiAnswerSchema.parse({
    equivalent,
    category: categoryResult.success ? categoryResult.data : "other",
    confidence: normalizeConfidence(obj.confidence),
    explanation: explanationSource?.trim().slice(0, 1500),
  });
}
