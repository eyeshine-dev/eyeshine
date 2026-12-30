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
import { GitHubApiError } from "../github/api";
import { pullRequestQuestions } from "../github/questions";
import type { CliIo } from "./main";
import { findPullRequest, pullRequestContext, type Run, runIn } from "./pull-request";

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

/** Where the questions come from. */
interface Source {
  questions: Question[];
  /** What to say when there are none. */
  none: string;
  /** Exit code when there are none. */
  code: 0 | 1 | 2;
  /** Branch where the answers have to be committed, when it is known. */
  branch?: string;
}

/** The questions of a pull request, with the person's own GitHub session. */
async function fromPullRequest(text: string, io: CliIo, run: Run): Promise<Source> {
  const env = io.env ?? {};
  const address = findPullRequest(text, env, run);
  const ctx = pullRequestContext(address, env, run);
  const name = `pull request #${address.number} of ${address.repository}`;
  try {
    const { questions, branch, sha, running } = await pullRequestQuestions(ctx, io.fetch);
    const commit = `${name} (commit ${sha.slice(0, 7)})`;
    return running
      ? { questions, branch, code: 1, none: `No questions yet in ${commit}: its workflows are still running` }
      : { questions, branch, code: 0, none: `No questions without an answer in ${commit}` };
  } catch (error) {
    // GitHub also says "not found" to whoever cannot see a private repository.
    if (error instanceof GitHubApiError && error.status === 404)
      throw new Error(
        `--pr: GitHub does not find ${name}, or your session cannot see it. If it is in another repository, pass its address`,
      );
    throw error;
  }
}

/**
 * `record [--pr <number|url> | --from <dir|zip>]`: answers the questions without a recorded answer of the latest run, of
 * the last commit of a pull request, or of the results of another computer, with the provider in `record` of the
 * `replay` provider. Questions that already have an answer are not asked again. Exit 0 when all of them have one in the
 * end, whatever it says; 1 when some could not be answered, or when the tests of the pull request have not finished.
 *
 * `record --export <dir>`: only copies the questions of the latest run to `<dir>`, for CI to publish them. Nothing is
 * created when there are none. Exit 0.
 */
export async function runRecord(argv: readonly string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({
    args: argv.slice(1),
    options: { pr: { type: "string" }, from: { type: "string" }, export: { type: "string" } },
    allowPositionals: false,
    strict: true,
  });
  if (Object.keys(values).length > 1) throw new TypeError("Use only one of --pr, --from and --export");
  const { config, rootDir } = await loadConfig({ cwd: io.cwd });
  const run = runIn(io.cwd);

  let source: Source;
  if (values.pr !== undefined) source = await fromPullRequest(values.pr, io, run);
  else if (values.from !== undefined) {
    const none = `eyeshine: --from: no questions in ${values.from}. The HTML report does not have them, the run does`;
    source = { questions: await readQuestions(values.from, io.cwd), none, code: 2 };
  } else {
    const latest = await readLatestManifest(rootDir, config.outputDir);
    if (latest === null) {
      io.stderr("No finalised run found\n");
      return 2;
    }
    const pending = unansweredKeys(latest.manifest.checks).length > 0;
    source = {
      questions: pending ? await readQuestions(join(latest.dir, QUESTIONS_DIR), io.cwd) : [],
      none: "Every question has its answer: there is nothing to record",
      code: 0,
    };
  }
  const { questions } = source;
  if (values.export !== undefined) {
    await writeQuestions(resolve(io.cwd, values.export), questions);
    io.stdout(`${plural(questions.length, "question")} without a recorded answer\n`);
    return 0;
  }
  if (questions.length === 0) {
    (source.code === 0 ? io.stdout : io.stderr)(`${source.none}\n`);
    return source.code;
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
  // The tests of the pull request only see what is in its branch.
  const here = run("git", ["branch", "--show-current"]);
  if (source.branch !== undefined && here !== null && here !== source.branch)
    io.stdout(`You are ${here === "" ? "on no branch" : `on ${here}`}: commit it on ${source.branch}\n`);
  return saved === questions.length ? 0 : 1;
}
