// A question to the model that had no recorded answer, as saved in a run (`runs/<id>/questions/<key>.question.json`).
// It is the whole request, so that another computer can ask it: `eyeshine record`.
import { z } from "zod";

export const QuestionSchema = z.object({
  version: z.literal(1),
  /** Name of the recorded answer that the tests will look for (ai/replay.ts cassetteKey). */
  key: z.string().regex(/^[0-9a-f]{24}$/),
  /** Id of the check that asked. */
  check: z.string().min(1),
  /** What is judged, for people: `region "offer"`, `whole image`, `area 1`. */
  subject: z.string().min(1),
  request: z.object({
    system: z.string(),
    evidenceKey: z.string().optional(),
    parts: z.array(
      z.discriminatedUnion("type", [
        z.object({ type: z.literal("text"), text: z.string() }),
        z.object({
          type: z.literal("image"),
          /** PNG, in base64. */
          png: z.base64(),
          label: z.string().optional(),
          optional: z.literal(true).optional(),
        }),
      ]),
    ),
    responseSchema: z.record(z.string(), z.unknown()).optional(),
    temperature: z.number().optional(),
    maxTokens: z.number().int().positive().optional(),
  }),
});
export type Question = z.output<typeof QuestionSchema>;
