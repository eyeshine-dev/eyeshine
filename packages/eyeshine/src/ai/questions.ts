// Turns a request that had no recorded answer into a question that can be saved, and back.
import type { Question } from "../core/schema/question";
import type { ContentPart, VisionRequest } from "./types";

/** The question of a request, for a run to save. `key` is the name of the recorded answer that is missing. */
export function toQuestion(
  request: VisionRequest,
  { key, check, subject }: Pick<Question, "key" | "check" | "subject">,
): Question {
  const { signal: _, parts, ...rest } = request;
  return {
    version: 1,
    key,
    check,
    subject,
    request: {
      ...rest,
      parts: parts.map((part) =>
        part.type === "text" ? part : { ...part, png: Buffer.from(part.png).toString("base64") },
      ),
    },
  };
}

/** The request of a question, as the tests would send it. */
export function toRequest({ request }: Question): VisionRequest {
  const { parts, evidenceKey, responseSchema, temperature, maxTokens, system } = request;
  return {
    system,
    ...(evidenceKey !== undefined ? { evidenceKey } : {}),
    parts: parts.map((part): ContentPart => {
      if (part.type === "text") return part;
      const { png, label, optional } = part;
      return {
        type: "image",
        png: new Uint8Array(Buffer.from(png, "base64")),
        ...(label !== undefined ? { label } : {}),
        ...(optional ? { optional } : {}),
      };
    }),
    ...(responseSchema !== undefined ? { responseSchema } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
  };
}
