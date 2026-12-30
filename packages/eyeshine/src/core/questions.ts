// The questions that a run could not answer: one file each, to ask them on a computer that has the model.
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { CheckResult } from "./schema/manifest";
import { type Question, QuestionSchema } from "./schema/question";
import { readZip } from "./zip";

/** Directory of the questions inside a run. */
export const QUESTIONS_DIR = "questions";
const SUFFIX = ".question.json";
/** Largest archive that is read. */
export const MAX_ARCHIVE_BYTES = 1024 ** 3;

/** Keys of the questions without a recorded answer in these checks, without repeating any. */
export function unansweredKeys(checks: readonly CheckResult[]): string[] {
  const verdicts = checks.flatMap((check) => check.ai?.verdicts ?? []);
  return [...new Set(verdicts.flatMap(({ unanswered }) => unanswered ?? []))];
}

/** Writes questions to `<dir>/<key>.question.json`, creating `dir`; nothing when there are none. */
export async function writeQuestions(dir: string, questions: readonly Question[]): Promise<void> {
  if (questions.length === 0) return;
  await mkdir(dir, { recursive: true });
  for (const question of questions)
    await writeFile(join(dir, `${question.key}${SUFFIX}`), `${JSON.stringify(question)}\n`);
}

/** Deletes from `dir` the questions that are not in `keys`: the ones of an attempt that a retry replaced. */
export async function pruneQuestions(dir: string, keys: readonly string[]): Promise<void> {
  const names = await readdir(dir).catch(() => []);
  for (const name of names)
    if (!keys.includes(name.slice(0, -SUFFIX.length))) await rm(join(dir, name), { force: true });
}

function parseQuestion(name: string, data: Uint8Array): Question {
  try {
    return QuestionSchema.parse(JSON.parse(new TextDecoder().decode(data)));
  } catch {
    throw new Error(`${name} is not a question that this version of eyeshine can read`);
  }
}

/** The questions of these files, sorted by check, then key, and without repeating any. */
function parseQuestions(files: readonly { name: string; data: Uint8Array }[]): Question[] {
  const questions = new Map<string, Question>();
  for (const { name, data } of files) {
    if (!name.endsWith(SUFFIX)) continue;
    const question = parseQuestion(basename(name), data);
    questions.set(question.key, question);
  }
  return [...questions.values()].sort((a, b) =>
    a.check === b.check ? (a.key < b.key ? -1 : 1) : a.check < b.check ? -1 : 1,
  );
}

/** The questions in ZIP archives, such as the artifacts of CI: see readQuestions. */
export function questionsInZips(archives: readonly Uint8Array[]): Question[] {
  return parseQuestions(archives.flatMap((archive) => readZip(archive)));
}

/**
 * The questions in `path` (relative to `cwd`): a directory at any depth, or a ZIP archive such as a CI artifact. Sorted by
 * check, then key, and without repeating any.
 * @throws {Error} when the path does not exist, is neither of both, or has a file that cannot be read.
 */
export async function readQuestions(path: string, cwd: string): Promise<Question[]> {
  const abs = resolve(cwd, path);
  const stats = await stat(abs).catch(() => null);
  if (stats === null) throw new Error(`${path} does not exist`);
  if (stats.isDirectory()) {
    const names = (await readdir(abs, { recursive: true })).filter((name) => name.endsWith(SUFFIX));
    return parseQuestions(
      await Promise.all(names.map(async (name) => ({ name, data: await readFile(join(abs, name)) }))),
    );
  }
  if (stats.size > MAX_ARCHIVE_BYTES) throw new Error(`${path} is larger than ${MAX_ARCHIVE_BYTES} bytes`);
  const data = await readFile(abs);
  if (data[0] !== 0x50 || data[1] !== 0x4b) throw new Error(`${path} is not a directory or a ZIP archive`);
  return questionsInZips([data]);
}
