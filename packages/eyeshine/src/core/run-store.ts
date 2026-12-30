// Run storage: per-check JSON while tests run, then one manifest per run.
//
// Layout under `<rootDir>/<outputDir>` (outputDir is resolved against rootDir unless absolute):
//   current/run.json                 run metadata written by beginRun
//   current/checks/<checkId>.json    one CheckResult per check (written by any worker process); here every id has the
//                                    variant of its project, see settleVariants
//   current/claims/<checkId>/        the tests that use an id, one file each (claimId); deleted by finalizeRun
//   current/<checkId>/...            artifacts of a check (actual.png, diff.png, baseline.png)
//   current/questions/               the questions without a recorded answer (questions.ts)
//   runs/<runId>/                    the `current` directory renamed by finalizeRun, plus manifest.json and report.html
//   latest.json                      { "runId": "...", "manifest": "runs/<runId>/manifest.json" }

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { writeReport } from "../report/html";
import { createRunId, detectCi } from "./ci";
import { sha256Hex } from "./hash";
import { baseCheckId } from "./naming";
import { pruneQuestions, QUESTIONS_DIR, unansweredKeys } from "./questions";
import { unusedProjectRules } from "./regions";
import { applyLedger, readLedger } from "./review";
import type { ResolvedConfig } from "./schema/config";
import type { CheckResult, RunManifest } from "./schema/manifest";
import { CheckResultSchema, RunManifestSchema } from "./schema/manifest";
import { summarize } from "./summary";

export interface RunInfo {
  id: string;
  runner: "playwright" | "cypress" | "cli";
  /** ISO-8601 timestamp. */
  startedAt: string;
  ci?: { provider: string; sha?: string; ref?: string; pr?: number; url?: string };
}

export interface RunPaths {
  /** Absolute output directory. */
  root: string;
  /** Absolute `<root>/current`. */
  current: string;
  /** Absolute `<root>/current/checks`. */
  checks: string;
  /** Absolute `<root>/current/claims`. */
  claims: string;
  /** Absolute `<root>/runs`. */
  runs: string;
  /** Absolute `<root>/latest.json`. */
  latest: string;
}

/** Absolute paths of the run storage. Pure (no I/O). */
export function runPaths(rootDir: string, outputDir: string): RunPaths {
  const root = resolve(rootDir, outputDir);
  const current = join(root, "current");
  return {
    root,
    current,
    checks: join(current, "checks"),
    claims: join(current, "claims"),
    runs: join(root, "runs"),
    latest: join(root, "latest.json"),
  };
}

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === "ENOENT";
}

/**
 * Starts a run: deletes any previous `current` directory, creates `current/checks` and `current/claims` and writes
 * `current/run.json`.
 * @returns the RunInfo that was written.
 */
export async function beginRun(rootDir: string, outputDir: string, info: RunInfo): Promise<RunInfo> {
  const paths = runPaths(rootDir, outputDir);
  await rm(paths.current, { recursive: true, force: true });
  await mkdir(paths.checks, { recursive: true });
  await mkdir(paths.claims);
  await writeFile(join(paths.current, "run.json"), JSON.stringify(info, null, 2));
  return info;
}

/** Reads `current/run.json`; null when there is no current run. */
export async function readCurrentRun(rootDir: string, outputDir: string): Promise<RunInfo | null> {
  const paths = runPaths(rootDir, outputDir);
  try {
    const raw = await readFile(join(paths.current, "run.json"), "utf8");
    return JSON.parse(raw) as RunInfo;
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
}

/**
 * Absolute directory for the artifacts of a check (`<root>/current/<checkId>`), created if missing.
 * @throws {TypeError} when checkId is empty, contains "/" or "\\", or is "." / "..".
 */
export async function ensureCheckDir(rootDir: string, outputDir: string, checkId: string): Promise<string> {
  if (
    checkId.length === 0 ||
    checkId === "." ||
    checkId === ".." ||
    checkId.includes("/") ||
    checkId.includes("\\")
  ) {
    throw new TypeError(`Unsafe check id: ${checkId}`);
  }
  const paths = runPaths(rootDir, outputDir);
  const dir = join(paths.current, checkId);
  await mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Validates a check with `CheckResultSchema` and writes it atomically (temporary file + rename) to
 * `current/checks/<check.id>.json`, overwriting a previous version of the same check.
 * @throws {Error} when there is no current run (missing `current/checks`), or a ZodError when the check is invalid.
 */
export async function writeCheck(rootDir: string, outputDir: string, check: CheckResult): Promise<void> {
  const paths = runPaths(rootDir, outputDir);
  try {
    await stat(paths.checks);
  } catch {
    throw new Error(`No current run at ${paths.current}; call beginRun() first`);
  }
  const valid = CheckResultSchema.parse(check);
  const file = join(paths.checks, `${check.id}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(valid, null, 2));
  await rename(tmp, file);
}

/** The test, and the name in it, that a check id comes from. */
export interface IdOwner {
  file: string;
  titlePath: readonly string[];
  name?: string;
}

/**
 * Notes that a test uses `checkId` and returns another test that uses it too, or null. Both would write and compare the
 * same baseline, and the run would keep one result. The projects, retries and repetitions of a test are one owner.
 *
 * Every test writes its own file and then looks at the others, so of two tests at the same time at least one sees the
 * other. Only runs that a runner hook started (beginRun) have claims: without one, `current` lives across executions
 * (watch modes, editors) and a renamed test would collide with its past.
 */
export async function claimId(
  rootDir: string,
  outputDir: string,
  checkId: string,
  owner: IdOwner,
): Promise<IdOwner | null> {
  const { claims } = runPaths(rootDir, outputDir);
  try {
    await stat(claims);
  } catch {
    return null;
  }
  const dir = join(claims, checkId);
  const text = JSON.stringify([owner.file, owner.titlePath, owner.name ?? null]);
  const mine = `${sha256Hex(text).slice(0, 16)}.json`;
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, mine), text);
  const other = (await readdir(dir)).sort().find((file) => file !== mine);
  if (other === undefined) return null;
  try {
    const [file, titlePath, name] = JSON.parse(await readFile(join(dir, other), "utf8"));
    return { file, titlePath, ...(name !== null ? { name } : {}) };
  } catch {
    return { file: "", titlePath: [] }; // Still being written: the clash is certain, its description is not.
  }
}

/**
 * While tests run, the results of every project have their own id, or the last one would replace the others (and could
 * hide a failure). When a check ran in a single project, the suffix says nothing and goes away.
 */
function settleVariants(checks: readonly CheckResult[]): CheckResult[] {
  const times = new Map<string, number>();
  for (const check of checks) times.set(baseCheckId(check), (times.get(baseCheckId(check)) ?? 0) + 1);
  return checks.map((check) => {
    if (check.variant === undefined || times.get(baseCheckId(check)) !== 1) return check;
    const { variant: _, ...rest } = check;
    return { ...rest, id: baseCheckId(check) };
  });
}

export interface FinalizeOptions {
  toolVersion: string;
  /** Configuration of the run: its regions that matched nothing are warned about (unusedProjectRules). */
  config?: ResolvedConfig;
  /** ISO-8601; default: now. */
  finishedAt?: string;
  /** Number of runs kept in `runs/` (the finalised one included). Default 10. */
  keepRuns?: number;
}

/**
 * Finalises the current run:
 * 1. reads `current/run.json` and every `current/checks/*.json` (sorted by check id);
 * 2. attaches review decisions recorded for the same evidence (core/review.ts ledger) and settles the ids of the
 *    projects (settleVariants);
 * 3. deletes the saved questions of attempts that a retry replaced, and builds the manifest `{ schemaVersion: 1, tool: { name: "eyeshine", version }, run: { ...info, finishedAt },
 *    checks, summary }` and validates it with `RunManifestSchema`;
 * 4. renames `current` to `runs/<runId>` (replacing an existing directory with the same name) and writes
 *    `runs/<runId>/manifest.json` (2-space indented JSON) and `runs/<runId>/report.html` (report/html.ts), so that whoever
 *    keeps the directory, such as a CI artifact, has a report to open;
 * 5. writes `latest.json`;
 * 6. deletes the oldest run directories so that at most `keepRuns` remain (run directories sort by name; the
 *    finalised run is never deleted).
 * @returns the manifest and the absolute run directory.
 * @throws {Error} when there is no current run.
 */
export async function finalizeRun(
  rootDir: string,
  outputDir: string,
  options: FinalizeOptions,
): Promise<{ manifest: RunManifest; dir: string }> {
  const paths = runPaths(rootDir, outputDir);
  let info: RunInfo;
  try {
    info = JSON.parse(await readFile(join(paths.current, "run.json"), "utf8")) as RunInfo;
  } catch (error) {
    if (isEnoent(error)) throw new Error(`No current run at ${paths.current}; call beginRun() first`);
    throw error;
  }

  const entries = await readdir(paths.checks, { withFileTypes: true });
  const checks: CheckResult[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const raw = await readFile(join(paths.checks, entry.name), "utf8");
    checks.push(CheckResultSchema.parse(JSON.parse(raw)));
  }
  // The ledger first: it also knows decisions made on the id of a project.
  const reviewed = settleVariants(applyLedger(checks, await readLedger(rootDir, outputDir)));
  reviewed.sort((a, b) => {
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
  await pruneQuestions(join(paths.current, QUESTIONS_DIR), unansweredKeys(reviewed));
  const summary = summarize(reviewed);
  const warnings = options.config ? unusedProjectRules(options.config, reviewed) : [];

  const manifest = RunManifestSchema.parse({
    schemaVersion: 1,
    tool: { name: "eyeshine", version: options.toolVersion },
    run: { ...info, finishedAt: options.finishedAt ?? new Date().toISOString() },
    checks: reviewed,
    summary,
    ...(warnings.length > 0 ? { warnings } : {}),
  });

  await mkdir(paths.runs, { recursive: true });
  const target = join(paths.runs, info.id);
  await rm(target, { recursive: true, force: true });
  await rm(paths.claims, { recursive: true, force: true });
  await rename(paths.current, target);
  await writeFile(join(target, "manifest.json"), JSON.stringify(manifest, null, 2));
  await writeReport(target, manifest);
  await writeFile(
    paths.latest,
    JSON.stringify({ runId: info.id, manifest: `runs/${info.id}/manifest.json` }, null, 2),
  );

  const keep = options.keepRuns ?? 10;
  const runDirs = (await readdir(paths.runs, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  let count = runDirs.length;
  for (const name of runDirs) {
    if (count <= keep) break;
    if (name === info.id) continue;
    await rm(join(paths.runs, name), { recursive: true, force: true });
    count -= 1;
  }

  return { manifest, dir: target };
}

/** Reads and validates a manifest file (ZodError when invalid). */
export async function readManifest(file: string): Promise<RunManifest> {
  return RunManifestSchema.parse(JSON.parse(await readFile(file, "utf8")));
}

/** Reads `latest.json` and its manifest; null when there is no finalised run. */
export async function readLatestManifest(
  rootDir: string,
  outputDir: string,
): Promise<{ manifest: RunManifest; dir: string } | null> {
  const paths = runPaths(rootDir, outputDir);
  let raw: string;
  try {
    raw = await readFile(paths.latest, "utf8");
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
  const latest = JSON.parse(raw) as { runId: string; manifest: string };
  const manifest = await readManifest(join(paths.root, latest.manifest));
  return { manifest, dir: join(paths.runs, latest.runId) };
}

/**
 * Makes sure a current run exists without ever deleting one: creates `current/checks` and, when missing,
 * `current/run.json` with a new run id (exclusive create, so parallel workers agree on one run).
 * Used when no runner hook called beginRun (e.g. the Playwright reporter is not configured).
 */
export async function ensureCurrentRun(
  rootDir: string,
  outputDir: string,
  runner: RunInfo["runner"],
): Promise<RunInfo> {
  const existing = await readCurrentRun(rootDir, outputDir);
  if (existing) return existing;
  const paths = runPaths(rootDir, outputDir);
  await mkdir(paths.checks, { recursive: true });
  const ci = detectCi();
  const info: RunInfo = {
    id: createRunId(),
    runner,
    startedAt: new Date().toISOString(),
    ...(ci ? { ci } : {}),
  };
  try {
    await writeFile(join(paths.current, "run.json"), JSON.stringify(info, null, 2), { flag: "wx" });
    return info;
  } catch (error) {
    const again = await readCurrentRun(rootDir, outputDir);
    if (again) return again;
    throw error;
  }
}

/** Synchronous version of beginRun, for hooks that cannot await (e.g. Playwright's reporter `onBegin`). */
export function beginRunSync(rootDir: string, outputDir: string, info: RunInfo): RunInfo {
  const paths = runPaths(rootDir, outputDir);
  rmSync(paths.current, { recursive: true, force: true });
  mkdirSync(paths.checks, { recursive: true });
  mkdirSync(paths.claims);
  writeFileSync(join(paths.current, "run.json"), JSON.stringify(info, null, 2));
  return info;
}

export { summarize };
