// `eyeshine record`: asks a model of one's own what the tests could not ask, and saves the answers for them. The usual
// case is CI without a model: it leaves the questions in its results, and somebody answers them on their computer.
import { join, resolve } from "node:path";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { parseAiAnswer } from "../ai/answer";
import { accepts } from "../ai/judge";
import { createVisionModel } from "../ai/model";
import { toRequest } from "../ai/questions";
import { cassetteKey, createReplayModel } from "../ai/replay";
import type { VisionModel } from "../ai/types";
import { loadConfig } from "../core/config-loader";
import { QUESTIONS_DIR, readQuestions, unansweredKeys, writeQuestions } from "../core/questions";
import { readLatestManifest } from "../core/run-store";
import type { Question } from "../core/schema/question";
import type { CliIo } from "./main";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Asks one question and saves its answer. Returns the line that says how it went. */
async function answer(
  question: Question,
  model: VisionModel,
  minConfidence: number,
): Promise<{ saved: boolean; line: string }> {
  const subject = `${question.check}, ${question.subject}`;
  try {
    const request = toRequest(question);
    if (cassetteKey(request) !== question.key)
      throw new Error(
        "another version of eyeshine saved this question; use the same one here and in the tests",
      );
    const verdict = parseAiAnswer((await model.complete(request)).text);
    const outcome = accepts(verdict, minConfidence) ? "accepted" : verdict.equivalent ? "unsure" : "rejected";
    const symbol = { accepted: "✓", unsure: "?", rejected: "✗" }[outcome];
    const explanation = stripVTControlCharacters(verdict.explanation).replace(/\s+/g, " ").trim();
    return {
      saved: true,
      line: `  ${symbol} ${subject}: ${outcome} (${verdict.confidence.toFixed(2)}) — ${explanation}`,
    };
  } catch (error) {
    return {
      saved: false,
      line: `  ! ${subject}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * `record [--from <dir|zip>]`: answers the questions without a recorded answer of the latest run, or of the results of
 * another computer, with the provider in `record` of the `replay` provider. Questions that already have an answer are not
 * asked again. Exit 0 when all of them have one in the end, whatever it says; 1 when some could not be answered.
 *
 * `record --export <dir>`: only copies the questions of the latest run to `<dir>`, for CI to publish them. Nothing is
 * created when there are none. Exit 0.
 */
export async function runRecord(argv: readonly string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({
    args: argv.slice(1),
    options: { from: { type: "string" }, export: { type: "string" } },
    allowPositionals: false,
    strict: true,
  });
  if (values.from !== undefined && values.export !== undefined)
    throw new TypeError("Use --from or --export, not both");
  const { config, rootDir } = await loadConfig({ cwd: io.cwd });

  let questions: Question[];
  if (values.from !== undefined) {
    questions = await readQuestions(values.from, io.cwd);
    if (questions.length === 0)
      throw new Error(
        `--from: no questions in ${values.from}. The HTML report does not have them, the run does`,
      );
  } else {
    const latest = await readLatestManifest(rootDir, config.outputDir);
    if (latest === null) {
      io.stderr("No finalised run found\n");
      return 2;
    }
    const pending = unansweredKeys(latest.manifest.checks).length > 0;
    questions = pending ? await readQuestions(join(latest.dir, QUESTIONS_DIR), io.cwd) : [];
  }
  if (values.export !== undefined) {
    await writeQuestions(resolve(io.cwd, values.export), questions);
    io.stdout(`${plural(questions.length, "question")} without a recorded answer\n`);
    return 0;
  }
  if (questions.length === 0) {
    io.stdout("Every question has its answer: there is nothing to record\n");
    return 0;
  }

  const provider = config.ai?.provider;
  if (!config.ai || provider?.type !== "replay" || !provider.record)
    throw new Error(
      'record needs a model to ask: in eyeshine.config, use the provider { type: "replay", record: <your model> }',
    );
  const inner = createVisionModel(provider.record, {
    env: io.env ?? {},
    rootDir,
    timeoutMs: config.ai.timeoutMs,
    ...(io.fetch ? { fetch: io.fetch } : {}),
  });
  const model = createReplayModel({
    cassetteDir: resolve(rootDir, provider.cassetteDir),
    mode: "auto",
    inner,
  });
  io.stdout(`Asking ${inner.model}: ${plural(questions.length, "question")}\n`);
  let saved = 0;
  for (const question of questions) {
    const result = await answer(question, model, config.ai.minConfidence);
    saved += Number(result.saved);
    io.stdout(`${result.line}\n`);
  }
  if (saved > 0)
    io.stdout(
      `${plural(saved, "answer")} in ${provider.cassetteDir}. Commit that folder: the tests will use it\n`,
    );
  return saved === questions.length ? 0 : 1;
}
