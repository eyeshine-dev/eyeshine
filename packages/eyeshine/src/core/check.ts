// Runner-independent orchestration of one visual check: baseline lookup, comparison, artifacts, manifest entry.
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { ZodError } from "zod";
import { compare } from "../engine/compare";
import { renderDiff } from "../engine/diff-image";
import { decodePng, encodePng } from "../engine/image";
import type { CompareResult, RgbaImage } from "../engine/types";
import { findBaseline, writeBaseline } from "./baselines";
import { evidenceHashOf } from "./evidence";
import { sha256Hex } from "./hash";
import { buildCheckId, buildFingerprint, type FingerprintParts } from "./naming";
import { QUESTIONS_DIR, writeQuestions } from "./questions";
import { applyOutcomes, loadRegionsFile, projectRules, resolveRegions, unmatchedWarnings } from "./regions";
import { applyLedger, readLedger } from "./review";
import { claimId, ensureCheckDir, ensureCurrentRun, type IdOwner, writeCheck } from "./run-store";
import type { AiVerdict } from "./schema/ai";
import type { ResolvedConfig } from "./schema/config";
import type { CheckResult, CheckStatus, ClusterResult, RegionResult } from "./schema/manifest";
import type { Question } from "./schema/question";
import type { MeasuredRect, RegionRule } from "./schema/regions";

/** What a runner adapter captured for one check. */
export interface Capture {
  /** PNG bytes of the screenshot. */
  png: Uint8Array;
  /** Device pixel ratio used for the screenshot. */
  dpr: number;
  /** CSS rects (relative to the screenshot origin) of the selectors used by the region rules. */
  selectorRects: Record<string, MeasuredRect[]>;
  /** Selectors that matched no element of the page (hidden or off-screen elements do match). */
  unmatchedSelectors?: readonly string[];
  /** Environment used for the fingerprint (dpr is taken from `dpr`). */
  environment: Omit<FingerprintParts, "dpr">;
}

/**
 * Runner snapshot-update flag:
 * - `none`: never write baselines (a missing baseline fails)
 * - `missing`: default behaviour, governed by `config.missingBaseline`
 * - `changed`: write a new baseline when the comparison fails
 * - `all`: always write the capture as the baseline
 */
export type UpdateMode = "none" | "missing" | "changed" | "all";

/** Everything the AI layer needs to judge a comparison that did not pass deterministically. */
export interface AiReviewInput {
  checkId: string;
  baseline: RgbaImage;
  actual: RgbaImage;
  /** Diff visualisation of the comparison; null when the sizes differ. */
  diff: RgbaImage | null;
  comparison: CompareResult;
  /** Region results after the deterministic comparison. */
  regions: RegionResult[];
  /** The rule of each region result (same order). */
  regionRules: RegionRule[];
  /** Description of the deterministic failure; "" when only AI regions are pending. */
  reasons: string;
  /** Hash of the differences to judge (see core/evidence.ts). */
  evidenceHash: string;
  /** True when a person already approved or rejected these same differences (core/review.ts ledger). */
  decided: boolean;
}

export interface AiReviewOutcome {
  status: Extract<CheckStatus, "passed" | "failed" | "ai-rescued" | "ai-rejected">;
  /** Whether the runner assertion passes. */
  pass: boolean;
  message: string;
  verdicts: AiVerdict[];
  /** Region results with AI verdicts applied (`passed`, `verdictIndex`). */
  regions: RegionResult[];
  /** Cluster results with explanation indexes. */
  clusters: ClusterResult[];
  /** True when a human must approve the result (AI rescue under the `review` policy). */
  reviewRequired: boolean;
  /** Questions without a recorded answer: the run saves them (core/questions.ts). */
  questions?: readonly Question[];
}

/** AI layer plugged into runCheck by the runner adapters (see `ai/reviewer`). Must not throw for model failures. */
export type AiReviewer = (input: AiReviewInput) => Promise<AiReviewOutcome>;

export interface CheckRequest {
  rootDir: string;
  config: ResolvedConfig;
  runner: "playwright" | "cypress" | "cli";
  test: CheckResult["test"];
  /** User-given check name. */
  name?: string;
  /** 0-based position among checks of the same test sharing the same name (or unnamed). */
  index: number;
  /** What tells this result apart from the ones of other projects in the same run (naming.ts variantOf). */
  variant?: string;
  /** Every rule of the check (code rules + sidecar rules, see collectRules). */
  rules: RegionRule[];
  capture: Capture;
  updateMode: UpdateMode;
  ci: boolean;
  /** Per-check overrides of the comparison settings. */
  comparison?: Partial<ResolvedConfig["comparison"]>;
  /** AI layer; when absent, AI regions with differences and deterministic failures simply fail. */
  ai?: AiReviewer;
}

export interface CheckOutcome {
  check: CheckResult;
  /** Whether the test assertion passes. */
  pass: boolean;
  /** Human-readable explanation for the runner. */
  message: string;
  /** Absolute paths of the artifacts (for runner attachments). */
  files: { actual: string; baseline?: string; diff?: string };
}

const DEFAULT_MISSING = (ci: boolean) => (ci ? "fail" : "write");

function pct(ratio: number): string {
  return `${(ratio * 100).toFixed(ratio < 0.0001 && ratio > 0 ? 4 : 2)}%`;
}

/** Human-readable reasons why a comparison did not pass (AI regions listed only when `aiRegions` is true). */
export function describeFailure(
  cmp: CompareResult,
  regions: RegionResult[],
  maxDiffRatio: number,
  baselineSize: { width: number; height: number },
  options: { aiRegions: boolean } = { aiRegions: true },
): string {
  if (cmp.status === "size-mismatch") {
    return `screenshot size changed from ${baselineSize.width}x${baselineSize.height} to ${cmp.width}x${cmp.height}`;
  }
  const parts: string[] = [];
  if (cmp.diffRatio > maxDiffRatio) {
    parts.push(
      `${cmp.diffPixels} pixels differ (${pct(cmp.diffRatio)}, allowed ${pct(maxDiffRatio)}) in ${cmp.clusters.length} area(s)`,
    );
  }
  for (const r of regions) {
    if (r.passed) continue;
    const label = r.name ?? r.selector ?? `region #${r.index}`;
    if (r.type === "ai") {
      if (options.aiRegions) parts.push(`AI region "${label}" changed and needs an AI verdict`);
    } else if (r.type === "displacement")
      parts.push(`displacement region "${label}" not found within its maxShift`);
    else parts.push(`tolerance region "${label}" differs by ${pct(r.diffRatio)}`);
  }
  return parts.join("; ");
}

/** Stable id of a check (as stored in the manifest and used for file names). */
/**
 * Test metadata safe to share: `file` relative to the project root with "/" separators. Absolute paths outside the
 * root keep only the file name, so manifests and CI artifacts never reveal machine paths.
 */
/** Artifact path stored in the manifest: relative to the run directory, always with "/" (manifests travel between
 * machines: CI artifacts reviewed elsewhere, report image links, PR comments). */
function manifestPath(runDir: string, file: string): string {
  return relative(runDir, file).split(sep).join("/");
}

export function portableTest(test: CheckResult["test"], rootDir: string): CheckResult["test"] {
  if (test.file === undefined) return test;
  let file = test.file;
  if (isAbsolute(file) || /^[A-Za-z]:[\\/]/.test(file)) {
    const rel = relative(rootDir, file);
    file = rel !== "" && !rel.startsWith("..") && !isAbsolute(rel) ? rel : basename(file.replace(/\\/g, "/"));
  }
  return { ...test, file: file.replace(/\\/g, "/") };
}

export function checkIdFor(test: CheckResult["test"], name: string | undefined, index: number): string {
  return buildCheckId(test.titlePath, name, index);
}

/** Id of a result in the current run: the id of the check and its project. */
const resultId = (id: string, variant: string | undefined): string =>
  variant === undefined ? id : `${id}.${variant}`;

/**
 * Rules of a check: the ones of the project configuration, the ones given in code and the ones of its regions sidecar
 * file. A rule of the test (in code or in its file) replaces the ones of the project for the same selector, so a clock
 * that every page ignores can be judged in one test.
 */
export async function collectRules(
  rootDir: string,
  config: ResolvedConfig,
  id: string,
  codeRules: readonly RegionRule[],
): Promise<RegionRule[]> {
  const own = [...codeRules, ...(await loadRegionsFile(rootDir, config.regionsDir, id))];
  const replaced = new Set(own.map((rule) => rule.selector));
  return [...projectRules(config).filter((rule) => !replaced.has(rule.selector)), ...own];
}

/** What identifies a check before anything is captured: enough to record that it could not run. */
export type CheckIdentity = Pick<
  CheckRequest,
  "rootDir" | "config" | "runner" | "test" | "name" | "index" | "variant"
>;

const describeOwner = ({ file, titlePath, name }: IdOwner): string => {
  if (titlePath.length === 0) return "another test";
  const title = titlePath.slice(1).join(" › ");
  return `"${title}"${name !== undefined ? ` (name "${name}")` : ""}${file !== "" ? ` in ${file}` : ""}`;
};

/**
 * Id of a check, reserved for its test in the current run. Titles become ids without symbols, capitals or folders, so
 * two tests can end with the same one ("total (€)" and "total ($)"): they would share a baseline and a result. The check
 * is then recorded as an error, next to the other one, and nothing is compared.
 * @throws {Error} naming both tests.
 */
export async function claimCheckId(check: CheckIdentity): Promise<string> {
  const id = checkIdFor(check.test, check.name, check.index);
  const { file = "", titlePath } = portableTest(check.test, check.rootDir);
  const owner: IdOwner = { file, titlePath, ...(check.name !== undefined ? { name: check.name } : {}) };
  const rival = await claimId(check.rootDir, check.config.outputDir, id, owner);
  if (rival === null) return id;
  const error = new Error(
    `Two checks would share the baseline "${id}": ${describeOwner(owner)} and ${describeOwner(rival)}. ` +
      "Give one of them a name, or change its title.",
  );
  await recordCheckError(check, error, {}, `${id}_clash-${sha256Hex(JSON.stringify(owner)).slice(0, 8)}`);
  throw error;
}

const MAX_ERROR_LENGTH = 500;

/**
 * One-line description of an error for the manifest (reports, pull-request comments): validation errors as
 * `<path>: <message>` joined with "; ", other errors as the first line of their message. Terminal colours are removed
 * and machine paths shortened (the project root becomes relative, the home directory "~"). The runner still shows the
 * complete error.
 */
export function describeError(error: unknown, rootDir: string): string {
  const message =
    error instanceof ZodError
      ? error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")
      : error instanceof Error
        ? error.message
        : String(error);
  let line = stripVTControlCharacters(message).trim().split(/\r?\n/, 1)[0] ?? "";
  line = line.replaceAll(`${rootDir}${sep}`, "");
  const home = homedir();
  if (home.length > 1) line = line.replaceAll(home, "~");
  if (line === "") line = "Unknown error";
  return line.length > MAX_ERROR_LENGTH ? `${line.slice(0, MAX_ERROR_LENGTH - 1)}…` : line;
}

/**
 * Records a check that could not run (status "error"), so a broken check never disappears from the run: without an
 * entry, the summary would count only the others and could read "all passed". Never throws: the original error is the
 * one the runner must report.
 */
export async function recordCheckError(
  check: CheckIdentity,
  error: unknown,
  known: Partial<Pick<CheckResult, "fingerprint" | "artifacts" | "durationMs">> = {},
  id = checkIdFor(check.test, check.name, check.index),
): Promise<void> {
  const { rootDir, config, variant } = check;
  try {
    await ensureCurrentRun(rootDir, config.outputDir, check.runner);
    await writeCheck(rootDir, config.outputDir, {
      id: resultId(id, variant),
      ...(variant !== undefined ? { variant } : {}),
      name: check.name ?? id,
      test: portableTest(check.test, rootDir),
      fingerprint: known.fingerprint ?? "unknown",
      status: "error",
      message: `The check could not run: ${describeError(error, rootDir)}`,
      baseline: { source: "none" },
      artifacts: known.artifacts ?? {},
      regions: [],
      clusters: [],
      durationMs: known.durationMs ?? 0,
    });
  } catch {
    // Nowhere to record it (for example, a full disk): the caller rethrows the original error.
  }
}

/** Runs `step` (what an adapter does before runCheck: rules, capture); when it fails, records the check and rethrows. */
export async function orRecordError<T>(check: CheckIdentity, step: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    return await step();
  } catch (error) {
    await recordCheckError(check, error, { durationMs: Date.now() - started });
    throw error;
  }
}

/** Decodes the baseline; the error names the file and says how to recover. */
function decodeBaseline(png: Uint8Array, path: string): RgbaImage {
  try {
    return decodePng(png);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `The baseline ${path} cannot be read (${reason}). Restore it, or delete it and run again to write a new one.`,
      { cause: error },
    );
  }
}

/**
 * Runs one visual check end to end and records it in the current run.
 * Never throws for comparison problems: they are reported through the returned outcome. Other errors (I/O, an
 * unreadable baseline) are recorded as a check with status "error" and propagate.
 */
export async function runCheck(req: CheckRequest): Promise<CheckOutcome> {
  const started = Date.now();
  const fingerprint = buildFingerprint(
    { ...req.capture.environment, dpr: req.capture.dpr },
    req.config.fingerprint,
  );
  const artifacts: CheckResult["artifacts"] = {};
  try {
    return await compareAndRecord(req, { started, fingerprint, artifacts });
  } catch (error) {
    await recordCheckError(req, error, { fingerprint, artifacts, durationMs: Date.now() - started });
    throw error;
  }
}

/** The body of runCheck. `artifacts` is filled as the files are written, so a failure can still show them. */
async function compareAndRecord(
  req: CheckRequest,
  {
    started,
    fingerprint,
    artifacts,
  }: { started: number; fingerprint: string; artifacts: CheckResult["artifacts"] },
): Promise<CheckOutcome> {
  const { config, rootDir, variant } = req;
  const id = checkIdFor(req.test, req.name, req.index);
  const inRun = resultId(id, variant);
  const comparison = { ...config.comparison, ...req.comparison };

  await ensureCurrentRun(rootDir, config.outputDir, req.runner);
  const dir = await ensureCheckDir(rootDir, config.outputDir, inRun);
  const runDir = join(dir, "..");
  const actualFile = join(dir, "actual.png");
  await writeFile(actualFile, req.capture.png);
  artifacts.actual = manifestPath(runDir, actualFile);
  const actualHash = sha256Hex(req.capture.png);
  const actual = decodePng(req.capture.png);

  const unmatched = req.capture.unmatchedSelectors ?? [];
  const warnings = unmatchedWarnings(req.rules, unmatched);
  // Optional regions that are not on this page, such as most of the ones of the project, are not listed in its result.
  const rules = req.rules.filter(
    (rule) => rule.optional !== true || rule.selector === undefined || !unmatched.includes(rule.selector),
  );
  const base: Omit<CheckResult, "status" | "baseline" | "durationMs"> = {
    id: inRun,
    ...(variant !== undefined ? { variant } : {}),
    name: req.name ?? id,
    test: portableTest(req.test, req.rootDir),
    fingerprint,
    artifacts,
    image: { width: actual.width, height: actual.height, dpr: req.capture.dpr },
    regions: [],
    clusters: [],
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  const finish = async (
    status: CheckStatus,
    pass: boolean,
    message: string,
    extra: Partial<CheckResult>,
    files: CheckOutcome["files"],
  ): Promise<CheckOutcome> => {
    const check: CheckResult = {
      ...base,
      baseline: { source: "none" },
      ...extra,
      status,
      message,
      durationMs: Date.now() - started,
    };
    await writeCheck(rootDir, config.outputDir, check);
    return { check, pass, message, files };
  };

  const write = async (message: string, status: CheckStatus, pass: boolean) => {
    const loc = await writeBaseline(rootDir, config.baselinesDir, fingerprint, id, req.capture.png);
    return finish(
      status,
      pass,
      message,
      { baseline: { path: loc.relativePath, source: "exact", hash: actualHash } },
      { actual: actualFile, baseline: loc.path },
    );
  };

  if (req.updateMode === "all") return write("Baseline updated", "passed", true);

  const baseline = await findBaseline(rootDir, config.baselinesDir, fingerprint, id, config.fallback);
  if (!baseline) {
    const policy = req.updateMode === "none" ? "fail" : (config.missingBaseline ?? DEFAULT_MISSING(req.ci));
    if (policy === "fail") {
      return finish("failed", false, `No baseline for "${id}" (${fingerprint})`, {}, { actual: actualFile });
    }
    return write(`New baseline written for "${id}" (${fingerprint})`, "new", policy === "write");
  }

  const baselinePng = new Uint8Array(await readFile(baseline.path));
  const baselineHash = sha256Hex(baselinePng);
  const baselineCopy = join(dir, "baseline.png");
  await copyFile(baseline.path, baselineCopy);
  const baselineInfo = { path: baseline.relativePath, source: baseline.source, hash: baselineHash } as const;
  const files: CheckOutcome["files"] = { actual: actualFile, baseline: baselineCopy };
  const baselineImage = decodeBaseline(baselinePng, baseline.relativePath);
  artifacts.baseline = manifestPath(runDir, baselineCopy);

  const resolved = resolveRegions({
    rules,
    dpr: req.capture.dpr,
    imageWidth: actual.width,
    imageHeight: actual.height,
    selectorRects: req.capture.selectorRects,
  });
  const cmp = compare(baselineImage, actual, resolved.engine, comparison);
  const regions = applyOutcomes(resolved.results, cmp.regions);
  const evidenceHash = evidenceHashOf({
    baselineHash,
    actualPng: req.capture.png,
    actual,
    comparison: cmp,
  });
  const extra: Partial<CheckResult> = {
    baseline: baselineInfo,
    regions,
    clusters: cmp.clusters.map((c) => ({ rect: c.rect, pixelCount: c.pixelCount })),
    comparison: {
      diffPixels: cmp.diffPixels,
      aaPixels: cmp.aaPixels,
      totalPixels: cmp.totalPixels,
      diffRatio: cmp.diffRatio,
      threshold: comparison.threshold,
      maxDiffRatio: comparison.maxDiffRatio,
    },
    review: { required: false, evidenceHash },
  };

  let diffImage: RgbaImage | null = null;
  if (cmp.mask && cmp.status !== "identical") {
    const diffFile = join(dir, "diff.png");
    diffImage = renderDiff(actual, cmp.mask);
    await writeFile(diffFile, encodePng(diffImage));
    files.diff = diffFile;
    artifacts.diff = manifestPath(runDir, diffFile);
  }

  const fallbackNote =
    baseline.source === "fallback" ? ` (compared with baseline of ${baseline.fingerprint})` : "";
  if (cmp.status === "identical" || cmp.status === "equivalent") {
    return finish("passed", true, `Matches baseline${fallbackNote}`, extra, files);
  }

  const reason = describeFailure(cmp, regions, comparison.maxDiffRatio, baselineImage);
  if (req.updateMode === "changed") {
    const loc = await writeBaseline(rootDir, config.baselinesDir, fingerprint, id, req.capture.png);
    return finish(
      "passed",
      true,
      `Baseline updated (${reason})`,
      { ...extra, baseline: { path: loc.relativePath, source: "exact", hash: actualHash } },
      files,
    );
  }
  if (req.ai) {
    const deterministic =
      cmp.status === "needs-ai"
        ? ""
        : describeFailure(cmp, regions, comparison.maxDiffRatio, baselineImage, { aiRegions: false });
    // A person may already have decided on this exact evidence (core/review.ts ledger).
    const [known] = applyLedger(
      [
        {
          id: inRun,
          ...(variant !== undefined ? { variant } : {}),
          status: "ai-rescued",
          review: { required: true, evidenceHash },
        } as CheckResult,
      ],
      await readLedger(rootDir, config.outputDir),
    );
    const decision = known?.review?.decision;
    const review = await req.ai({
      checkId: id,
      baseline: baselineImage,
      actual,
      diff: diffImage,
      comparison: cmp,
      regions,
      regionRules: resolved.rules,
      reasons: deterministic,
      evidenceHash,
      decided: decision !== undefined,
    });
    await writeQuestions(join(runDir, QUESTIONS_DIR), review.questions ?? []);
    let pass = review.pass;
    let note = "";
    if (review.status === "ai-rescued" && review.reviewRequired && decision) {
      pass = decision.action === "approve";
      note = ` [${decision.action === "reject" ? "rejected" : "approved"} by ${decision.by}${decision.reason ? `: ${decision.reason}` : ""}]`;
    }
    return finish(
      review.status,
      pass,
      `Screenshot "${id}"${fallbackNote}: ${review.message}${note}`,
      {
        ...extra,
        regions: review.regions,
        clusters: review.clusters,
        ai: { verdicts: review.verdicts },
        review: { required: review.reviewRequired, evidenceHash },
      },
      files,
    );
  }
  return finish("failed", false, `Screenshot "${id}" does not match${fallbackNote}: ${reason}`, extra, files);
}
