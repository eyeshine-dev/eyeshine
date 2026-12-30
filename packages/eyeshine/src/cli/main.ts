// `eyeshine` command line. `main` never exits the process: it returns the exit code.
//   0 = success / images match, 1 = visual difference or failed checks, 2 = usage or runtime error.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatEvalTable, scoreEval } from "../ai/eval";
import { evalCases, loadEvalDataset, runEval, unstableCases } from "../ai/eval-run";
import { createVisionModel } from "../ai/model";
import { loadConfig } from "../core/config-loader";
import { formatMarkdownSummary } from "../core/markdown-summary";
import { formatRunSummary } from "../core/messages";
import { resolveRegions } from "../core/regions";
import { pendingReviews, type ReviewAction, recordDecisions } from "../core/review";
import { applyReviewActions } from "../core/review-actions";
import { finalizeRun, readCurrentRun, readLatestManifest, readManifest, runPaths } from "../core/run-store";
import { resolveConfig } from "../core/schema/config";
import type { RunManifest } from "../core/schema/manifest";
import { type RegionRule, RegionRuleSchema } from "../core/schema/regions";
import { failingCount } from "../core/summary";
import { readZip } from "../core/zip";
import { compare } from "../engine/compare";
import { renderDiff } from "../engine/diff-image";
import { decodePng, encodePng } from "../engine/image";
import type { CompareOptions } from "../engine/types";
import { DEFAULT_BOT_LOGIN, GitHubApiError } from "../github/api";
import { isForkPullRequest, pullRequestHeadSha, runUrlFromEnv } from "../github/event";
import {
  handleReviewComment,
  handleReviewEdit,
  publishRunReview,
  pullRequestDecisions,
} from "../github/flow";
import { findOpenPullRequest } from "../github/git";
import { reviewStatus } from "../github/status";
import { mcpMethods, serveStdio } from "../mcp/server";
import { writeReport, writeSingleFileReport } from "../report/html";
import { prepareFrom } from "../ui/from";
import { startUiServer } from "../ui/server";
import { VERSION } from "../version";
import { githubContextFromEnv, writeStepSummary } from "./github";
import { runRecord } from "./record";

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: string;
  env?: Record<string, string | undefined>;
  /** fetch implementation for network commands (tests). Default globalThis.fetch. */
  fetch?: typeof fetch;
  /** Input of stdio commands (`mcp`). Default process.stdin. */
  stdin?: Readable;
}

/** Usage text listing the commands `compare`, `report`, `finalize` and the `--version` / `--help` flags. */
export const USAGE: string = `eyeshine - local-first visual testing

Usage: eyeshine <command> [options]

Commands:
  compare <baseline.png> <actual.png> [options]   Compare two PNG screenshots
  report [--run <runId>]                          Write the HTML report of a run (latest by default)
         [--single-file <file.html>]              as one file with its images inside, to send it or publish it
  record [--pr <number|url>]                      Ask your model what the tests could not, and save its answers: in the
                                                  latest run, or in a pull request (with your session of gh)
         [--from <dir|zip>]                       in the results of another computer or CI
         [--export <dir>]                         only copy those questions there, for CI to publish them
  finalize                                        Finalize the current run and write its manifest
  eval <dataset.json> [--runs <n>] [--json <out>] Score the configured vision model on labelled screenshot pairs
  approve <checkId...> | --all-pending [--run <runId>] [--by <name>] [--reason <text>]
                                                  Approve AI-rescued differences only this time (same baseline)
  reject <checkId...> | --all-pending [...]       Mark AI-rescued differences as bugs
  update <checkId...> [...]                       Approve the new captures and make them the baselines
  ui [--port <n>] [--open]                        Review UI on http://127.0.0.1 (approve, reject, update)
      [--from <dir|zip>]                          review the runs of a CI artifact (updates write here)
  mcp                                             Read-only MCP server on stdio (for AI assistants)
  github [--run <runId>] [--report-url <url>] [--questions-url <url>] [--no-comment] [--no-images]
         [--images-branch <name>] [--bot-login <login>] [--status-context <name>]
                                                  GitHub Actions: job summary, PR comment with images, review status
  github decisions                                Before the tests: fetch the decisions made in the pull request
  github review [--disallow-self-approval] [--bot-login <login>] [--status-context <name>]
         [--dispatch-workflow <file>]   workflow to start after a baseline update from the PR
                                                  GitHub Actions (issue_comment): /eyeshine approve|reject|update|undo, review boxes

Compare options:
  --regions <file.json>   JSON array of region rules (rect rules only, selectors are not supported)
  --threshold <n>         Per-pixel perceptual threshold, 0..1
  --max-diff-ratio <n>    Allowed ratio of differing pixels, 0..1
  --include-aa            Count anti-aliased pixels as differences
  --diff <out.png>        Write a diff image when the comparison is not identical
  --json                  Print the result as a single line of JSON

General options:
  -v, --version           Print the version
  -h, --help, help        Print this help

Exit codes: 0 = pass, 1 = differences found or failed checks, 2 = usage or runtime error.`;

/**
 * Runs the CLI.
 *
 * - no arguments → USAGE on stderr, exit 2.
 * - `--help` / `-h` / `help` → USAGE on stdout, exit 0.
 * - `--version` / `-v` / `version` → `VERSION + "\n"` on stdout (from "../version"), exit 0.
 * - unknown command → `Unknown command: <name>\n` + USAGE on stderr, exit 2.
 *
 * `compare <baseline.png> <actual.png> [--regions <file.json>] [--threshold <n>] [--max-diff-ratio <n>] [--include-aa]
 *   [--diff <out.png>] [--json]`
 *   Paths are relative to `io.cwd`. Comparison settings start from the config defaults (`resolveConfig().comparison`)
 *   and are overridden by the flags. `--regions` is a JSON array of region rules that must use `rect` (CSS px = image px,
 *   dpr 1); selector rules → error `--regions: selector rules are not supported by compare` (exit 2).
 *   Runs the engine `compare`. With `--diff`, writes `renderDiff(actual, mask)` as PNG when a mask exists.
 *   Output with `--json`: `JSON.stringify({ status, pass, width, height, diffPixels, aaPixels, diffRatio, clusters, regions })
 *   + "\n"` where pass = status is "identical" or "equivalent" and regions are the engine outcomes.
 *   Output without `--json`: one line `PASS <status>` or `FAIL <status>: <diffPixels> pixels differ (<diffRatio × 100 with 2
 *   decimals>%)` followed by "\n".
 *   Exit 0 when pass, 1 otherwise. Missing files, invalid PNGs, invalid numbers or regions → message on stderr, exit 2.
 *
 * `report [--run <runId>] [--single-file <file>]`
 *   Loads the config from `io.cwd` (loadConfig). Uses the run `<outputDir>/runs/<runId>` (its manifest.json) or, without
 *   `--run`, the latest finalised run. Writes the HTML report with `writeReport` or, with `--single-file` (relative to
 *   `io.cwd`), `writeSingleFileReport`, and prints its absolute path + "\n".
 *   No run found → `No finalised run found\n` on stderr, exit 2.
 *
 * `finalize`
 *   Loads the config from `io.cwd`; if there is no current run → `No current run to finalize\n` on stderr, exit 2.
 *   Otherwise finalizeRun(rootDir, outputDir, { toolVersion: VERSION }), prints `formatRunSummary(manifest, dir) + "\n"`
 *   and exits 1 when failingCount(summary) > 0, else 0.
 *
 * Arguments are parsed with `node:util` parseArgs (`allowPositionals: true`, strict). Parse errors → message on stderr,
 * exit 2. Unexpected exceptions → `eyeshine: <message>\n` on stderr, exit 2.
 */
export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  const command = argv[0];
  try {
    if (command === undefined) {
      io.stderr(`${USAGE}\n`);
      return 2;
    }
    switch (command) {
      case "--help":
      case "-h":
      case "help":
        io.stdout(`${USAGE}\n`);
        return 0;
      case "--version":
      case "-v":
      case "version":
        io.stdout(`${VERSION}\n`);
        return 0;
      case "compare":
        return await runCompare(argv, io);
      case "report":
        return await runReport(argv, io);
      case "approve":
      case "reject":
      case "update":
        return await runReview(command, argv, io);
      case "ui":
        return await runUi(argv, io);
      case "github":
        return await runGithub(argv, io);
      case "mcp":
        return await runMcp(argv, io);
      case "eval":
        return await runEvalCommand(argv, io);
      case "record":
        return await runRecord(argv, io);
      case "finalize":
        return await runFinalize(io);
      default:
        io.stderr(`Unknown command: ${command}\n${USAGE}\n`);
        return 2;
    }
  } catch (error: unknown) {
    io.stderr(`eyeshine: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
}

async function runCompare(argv: readonly string[], io: CliIo): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv.slice(1),
    options: {
      regions: { type: "string" },
      threshold: { type: "string" },
      "max-diff-ratio": { type: "string" },
      "include-aa": { type: "boolean" },
      diff: { type: "string" },
      json: { type: "boolean" },
    },
    allowPositionals: true,
    strict: true,
  });
  const baselineFile = positionals[0];
  const actualFile = positionals[1];
  if (positionals.length !== 2 || baselineFile === undefined || actualFile === undefined) {
    throw new Error(`compare expects exactly 2 image paths (got ${positionals.length}).\n\n${USAGE}`);
  }
  const baseline = decodePng(new Uint8Array(await readFile(resolve(io.cwd, baselineFile))));
  const actual = decodePng(new Uint8Array(await readFile(resolve(io.cwd, actualFile))));

  const overrides: Partial<CompareOptions> = {};
  if (values.threshold !== undefined) {
    overrides.threshold = parseRatio(values.threshold, "--threshold");
  }
  if (values["max-diff-ratio"] !== undefined) {
    overrides.maxDiffRatio = parseRatio(values["max-diff-ratio"], "--max-diff-ratio");
  }
  if (values["include-aa"]) {
    overrides.includeAA = true;
  }
  const options: CompareOptions = { ...resolveConfig().comparison, ...overrides };

  const rules = values.regions !== undefined ? await loadRegionRules(values.regions, io.cwd) : [];
  const { engine: regions } = resolveRegions({
    rules,
    dpr: 1,
    imageWidth: actual.width,
    imageHeight: actual.height,
    selectorRects: {},
  });

  const result = compare(baseline, actual, regions, options);
  const pass = result.status === "identical" || result.status === "equivalent";

  if (values.diff !== undefined && result.mask !== null) {
    const outFile = resolve(io.cwd, values.diff);
    await mkdir(dirname(outFile), { recursive: true });
    await writeFile(outFile, encodePng(renderDiff(actual, result.mask)));
  }

  if (values.json) {
    io.stdout(
      `${JSON.stringify({
        status: result.status,
        pass,
        width: result.width,
        height: result.height,
        diffPixels: result.diffPixels,
        aaPixels: result.aaPixels,
        diffRatio: result.diffRatio,
        clusters: result.clusters,
        regions: result.regions,
      })}\n`,
    );
  } else if (pass) {
    io.stdout(`PASS ${result.status}\n`);
  } else {
    io.stdout(
      `FAIL ${result.status}: ${result.diffPixels} pixels differ (${(result.diffRatio * 100).toFixed(2)}%)\n`,
    );
  }
  return pass ? 0 : 1;
}

async function runReport(argv: readonly string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({
    args: argv.slice(1),
    options: { run: { type: "string" }, "single-file": { type: "string" } },
    allowPositionals: true,
    strict: true,
  });
  const singleFile = values["single-file"];
  const { config, rootDir } = await loadConfig({ cwd: io.cwd });
  let manifest: RunManifest;
  let dir: string;
  if (values.run !== undefined) {
    if (!/^[\w.-]+$/.test(values.run) || values.run === "." || values.run === "..") {
      throw new TypeError(`--run: invalid run id "${values.run}"`);
    }
    dir = join(runPaths(rootDir, config.outputDir).runs, values.run);
    manifest = await readManifest(join(dir, "manifest.json"));
  } else {
    const latest = await readLatestManifest(rootDir, config.outputDir);
    if (latest === null) {
      io.stderr("No finalised run found\n");
      return 2;
    }
    manifest = latest.manifest;
    dir = latest.dir;
  }
  const file = singleFile
    ? await writeSingleFileReport(dir, manifest, resolve(io.cwd, singleFile))
    : await writeReport(dir, manifest);
  io.stdout(`${file}\n`);
  return 0;
}

async function runFinalize(io: CliIo): Promise<number> {
  const { config, rootDir } = await loadConfig({ cwd: io.cwd });
  const current = await readCurrentRun(rootDir, config.outputDir);
  if (current === null) {
    io.stderr("No current run to finalize\n");
    return 2;
  }
  const { manifest, dir } = await finalizeRun(rootDir, config.outputDir, { toolVersion: VERSION, config });
  io.stdout(`${formatRunSummary(manifest, dir)}\n`);
  const summary = manifest.summary;
  return failingCount(summary) > 0 ? 1 : 0;
}

/** Parses a 0..1 ratio flag; throws a RangeError when the text is not a finite number within that range. */
function parseRatio(text: string, flag: string): number {
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError(`${flag} must be a number between 0 and 1`);
  }
  return value;
}

/**
 * Reads and validates a `--regions` file (resolved against `cwd`): a JSON array of region rules.
 * @throws {SyntaxError} when the file is not valid JSON.
 * @throws {TypeError} when the parsed value is not an array.
 * @throws {ZodError} when a rule fails `RegionRuleSchema`.
 * @throws {Error} when a rule uses `selector` (not supported by compare).
 */
async function loadRegionRules(file: string, cwd: string): Promise<RegionRule[]> {
  const parsed: unknown = JSON.parse(await readFile(resolve(cwd, file), "utf8"));
  if (!Array.isArray(parsed)) {
    throw new TypeError("--regions: expected a JSON array of region rules");
  }
  const rules: RegionRule[] = parsed.map((item: unknown) => RegionRuleSchema.parse(item));
  if (rules.some((rule) => rule.selector !== undefined)) {
    throw new Error("--regions: selector rules are not supported by compare");
  }
  return rules;
}

async function runEvalCommand(argv: readonly string[], io: CliIo): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv.slice(1),
    options: { runs: { type: "string" }, json: { type: "string" } },
    allowPositionals: true,
    strict: true,
  });
  const datasetArg = positionals[0];
  if (positionals.length !== 1 || datasetArg === undefined) {
    throw new Error(`eval expects exactly 1 dataset file (got ${positionals.length})`);
  }
  const runs = values.runs === undefined ? 1 : Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > 20)
    throw new RangeError("--runs must be an integer between 1 and 20");

  const { config, rootDir } = await loadConfig({ cwd: io.cwd });
  if (!config.ai) throw new Error("eval needs an `ai` section in the eyeshine configuration");
  let live = config.ai.provider;
  if (live.type === "replay") {
    if (!live.record)
      throw new Error(
        "eval needs a live model: add `record` to the replay provider or configure a live provider",
      );
    live = live.record;
  }
  const model = createVisionModel(live, { env: io.env ?? {}, rootDir, timeoutMs: config.ai.timeoutMs });
  const datasetFile = resolve(io.cwd, datasetArg);
  const dataset = await loadEvalDataset(datasetFile);
  const minConfidence = config.ai.minConfidence;

  io.stderr(
    `Evaluating ${model.provider}/${model.model} on ${dataset.cases.length} case(s) × ${runs} run(s)\n`,
  );
  const outcomes = await runEval(dataset, datasetFile, {
    model,
    ai: config.ai,
    comparison: config.comparison,
    runs,
    onOutcome: (outcome, evalCase, verdict) => {
      const accepted = outcome.answer?.equivalent === true && outcome.answer.confidence >= minConfidence;
      const ok = outcome.answer !== null && accepted === (evalCase.expected === "equivalent");
      const decision =
        outcome.answer === null
          ? `no answer (${outcome.error ?? "unknown"})`
          : `${accepted ? "accepted" : "rejected"} ${outcome.answer.confidence.toFixed(2)}`;
      const why = ok || !verdict ? "" : ` — ${verdict.explanation.replace(/\s+/g, " ").slice(0, 160)}`;
      io.stderr(`  ${ok ? "✓" : "✗"} ${evalCase.id}: expected ${evalCase.expected}, ${decision}${why}\n`);
    },
  });

  const metrics = scoreEval(evalCases(dataset), outcomes, minConfidence);
  io.stdout(`${formatEvalTable(metrics)}\n`);
  if (runs > 1) {
    const unstable = unstableCases(outcomes, minConfidence);
    io.stdout(
      `\nStable across ${runs} runs: ${dataset.cases.length - unstable.length}/${dataset.cases.length} cases`,
    );
    io.stdout(unstable.length > 0 ? ` (unstable: ${unstable.join(", ")})\n` : "\n");
  }
  if (values.json !== undefined) {
    const out = resolve(io.cwd, values.json);
    await mkdir(dirname(out), { recursive: true });
    const report = { dataset: datasetArg, minConfidence, runs, metrics, outcomes };
    await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
  }
  return 0;
}

async function runGithub(argv: readonly string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv.slice(1),
    options: {
      run: { type: "string" },
      "report-url": { type: "string" },
      "questions-url": { type: "string" },
      "no-comment": { type: "boolean" },
      "bot-login": { type: "string" },
      "status-context": { type: "string" },
      "disallow-self-approval": { type: "boolean" },
      "images-branch": { type: "string" },
      "no-images": { type: "boolean" },
      "dispatch-workflow": { type: "string" },
    },
    allowPositionals: true,
    strict: true,
  });
  const sub = positionals[0];
  if (positionals.length > 1 || (sub !== undefined && sub !== "review" && sub !== "decisions")) {
    io.stderr(`Usage: eyeshine github [decisions|review] [options]\n`);
    return 2;
  }
  const env = io.env ?? {};
  const fetchImpl = io.fetch ?? globalThis.fetch;
  const log = (line: string) => io.stdout(`${line}\n`);
  const botLogin = values["bot-login"] ?? (env.EYESHINE_BOT_LOGIN || DEFAULT_BOT_LOGIN);
  const targetUrl = runUrlFromEnv(env);
  const flow = {
    botLogin,
    fetchImpl,
    log,
    ...(targetUrl ? { targetUrl } : {}),
    ...(values["status-context"] ? { statusContext: values["status-context"] } : {}),
  };
  const ctx = await githubContextFromEnv(env);
  const event = await readEvent(env);

  if (sub === "review") {
    if (ctx === null) {
      io.stderr(
        "eyeshine github review runs on GitHub Actions (GITHUB_ACTIONS, GITHUB_TOKEN, GITHUB_REPOSITORY)\n",
      );
      return 2;
    }
    // Authors may approve their own visual changes unless the team opts out (approving the pull request itself is
    // branch protection's job).
    const allowSelfApproval =
      values["disallow-self-approval"] !== true && env.EYESHINE_ALLOW_SELF_APPROVAL !== "false";
    const action = (event as { action?: unknown } | null)?.action;
    const dispatch = values["dispatch-workflow"] ?? env.EYESHINE_DISPATCH_WORKFLOW;
    const job = { ...flow, ctx, allowSelfApproval, ...(dispatch ? { dispatchWorkflow: dispatch } : {}) };
    log(action === "edited" ? await handleReviewEdit(event, job) : await handleReviewComment(event, job));
    return 0;
  }

  const { config, rootDir } = await loadConfig({ cwd: io.cwd });
  let headSha = pullRequestHeadSha(event);
  // workflow_dispatch (the re-run after a baseline update): the event has no pull request; find it by branch.
  if (ctx?.pullRequest === null && env.GITHUB_EVENT_NAME === "workflow_dispatch" && env.GITHUB_REF_NAME) {
    const found = await findOpenPullRequest(ctx, env.GITHUB_REF_NAME, fetchImpl);
    if (found !== null && found.headSha === env.GITHUB_SHA) {
      ctx.pullRequest = found.number;
      headSha = found.headSha;
      log(`Pull request #${found.number} (branch ${env.GITHUB_REF_NAME})`);
    }
  }

  if (sub === "decisions") {
    if (!ctx?.pullRequest) {
      log("No pull request: no decisions to fetch");
      return 0;
    }
    let decisions: Awaited<ReturnType<typeof pullRequestDecisions>>;
    try {
      decisions = await pullRequestDecisions(ctx, botLogin, fetchImpl);
    } catch (error) {
      // Not worth stopping the tests: without the decisions, the AI judges those differences again.
      const reason = error instanceof Error ? error.message : String(error);
      io.stderr(`The decisions of pull request #${ctx.pullRequest} could not be fetched: ${reason}\n`);
      return 0;
    }
    await recordDecisions(
      rootDir,
      config.outputDir,
      decisions.map(({ checkId, ...decision }) => ({ checkId, decision })),
    );
    log(`${decisions.length} decision(s) made in pull request #${ctx.pullRequest}`);
    return 0;
  }

  const run = await loadRun(rootDir, config.outputDir, values.run);
  if (run === null) {
    io.stderr("No finalised run found\n");
    return 2;
  }
  const options = {
    ...(values["report-url"] !== undefined ? { reportUrl: values["report-url"] } : {}),
    ...(values["questions-url"] !== undefined ? { questionsUrl: values["questions-url"] } : {}),
  };
  const summary = formatMarkdownSummary(run.manifest, {
    ...options,
    ...(ctx?.pullRequest ? { pullRequest: ctx.pullRequest } : {}),
  });
  if (await writeStepSummary(summary, env)) log("Job summary written");
  else io.stdout(summary);
  if (ctx === null) return 0;
  if (ctx.pullRequest === null) return 0;
  if (headSha === null) {
    io.stderr("No pull request head commit in the event payload: review status and comment skipped\n");
    return 0;
  }
  const imagesBranch = values["images-branch"] ?? (env.EYESHINE_IMAGES_BRANCH || "eyeshine-images");
  try {
    await publishRunReview(run.manifest, headSha, {
      ...flow,
      ctx,
      ...(options.reportUrl ? { reportUrl: options.reportUrl } : {}),
      ...(options.questionsUrl ? { questionsUrl: options.questionsUrl } : {}),
      comment: values["no-comment"] !== true,
      serverUrl: (env.GITHUB_SERVER_URL || "https://github.com").replace(/\/+$/, ""),
      ...(values["no-images"] === true
        ? {}
        : {
            images: {
              branch: imagesBranch,
              serverUrl: (env.GITHUB_SERVER_URL || "https://github.com").replace(/\/+$/, ""),
              runDir: run.dir,
              ...repoBaselinesDir(rootDir, config.baselinesDir, env.GITHUB_WORKSPACE),
            },
          }),
    });
  } catch (error) {
    // The same answer on a pull request of this repository is a missing permission: that one must be reported.
    if (!(error instanceof GitHubApiError) || error.status !== 403 || !isForkPullRequest(event)) throw error;
    return await reportReadOnlyFork(run.manifest, io);
  }
  return 0;
}

/**
 * Result of `eyeshine github` on a pull request from a fork, where GitHub only gives a read-only token: no comment, no
 * images and no `eyeshine/review` status, only the job summary. That status is what keeps an unreviewed AI-rescued
 * change from being merged, so without it the step itself fails (exit 1) while the run has changes awaiting review or
 * rejected; otherwise exit 0 (failed checks already fail the test step).
 */
async function reportReadOnlyFork(manifest: RunManifest, io: CliIo): Promise<number> {
  const lines = [
    "Pull request from a fork: GitHub gives it a read-only token, so there is no comment and no review status. " +
      "The results are in the job summary and in the run artifact.",
  ];
  const status = reviewStatus(manifest);
  if (status.state !== "success") {
    lines.push(
      `${status.description}: this step fails because the pull request cannot show it. A maintainer can look at the ` +
        "run with `eyeshine ui --from <artifact.zip>` and commit the accepted captures as baselines.",
    );
  }
  await writeStepSummary(`\n${lines.map((line) => `> ${line}`).join("\n>\n")}`, io.env ?? {});
  for (const line of lines) io.stdout(`${line}\n`);
  return status.state === "success" ? 0 : 1;
}

/**
 * The baselines directory relative to the repository root (GITHUB_WORKSPACE, else the project root), with "/"
 * separators, for the commits made from pull requests; nothing when it is outside the repository.
 */
function repoBaselinesDir(
  rootDir: string,
  baselinesDir: string,
  workspace: string | undefined,
): { baselinesDir?: string } {
  const rel = relative(workspace || rootDir, resolve(rootDir, baselinesDir))
    .split(sep)
    .join("/");
  return rel === "" || rel.startsWith("..") || isAbsolute(rel) ? {} : { baselinesDir: rel };
}

/** The GitHub Actions event payload (GITHUB_EVENT_PATH), or null. */
async function readEvent(env: Record<string, string | undefined>): Promise<unknown> {
  const path = env.GITHUB_EVENT_PATH;
  if (!path) return null;
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch {
    return null;
  }
}

/** Manifest and directory of the run `runId`, or of the latest finalised run; null when there is none. */
async function loadRun(
  rootDir: string,
  outputDir: string,
  runId: string | undefined,
): Promise<{ manifest: RunManifest; dir: string } | null> {
  if (runId === undefined) return await readLatestManifest(rootDir, outputDir);
  if (!/^[\w.-]+$/.test(runId) || runId === "." || runId === "..")
    throw new TypeError(`--run: invalid run id "${runId}"`);
  const dir = join(runPaths(rootDir, outputDir).runs, runId);
  return { manifest: await readManifest(join(dir, "manifest.json")), dir };
}

/** Reviewer name: --by, else EYESHINE_REVIEWER, else `git config user.name`. */
function reviewerName(by: string | undefined, io: CliIo): string | undefined {
  if (by !== undefined && by.trim() !== "") return by.trim();
  const fromEnv = io.env?.EYESHINE_REVIEWER?.trim();
  if (fromEnv) return fromEnv;
  const git = spawnSync("git", ["config", "user.name"], { cwd: io.cwd, encoding: "utf8" });
  const name = git.status === 0 ? git.stdout.trim() : "";
  return name === "" ? undefined : name;
}

async function runReview(action: ReviewAction, argv: readonly string[], io: CliIo): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv.slice(1),
    options: {
      run: { type: "string" },
      by: { type: "string" },
      reason: { type: "string" },
      "all-pending": { type: "boolean" },
    },
    allowPositionals: true,
    strict: true,
  });
  if (values["all-pending"] && action === "update") throw new TypeError("update needs explicit check ids");
  if (values["all-pending"] && positionals.length > 0)
    throw new TypeError("Pass check ids or --all-pending, not both");
  const by = reviewerName(values.by, io);
  if (by === undefined)
    throw new Error("Who is deciding? Pass --by <name>, set EYESHINE_REVIEWER or git user.name");

  const { config, rootDir } = await loadConfig({ cwd: io.cwd });
  const run = await loadRun(rootDir, config.outputDir, values.run);
  if (run === null) {
    io.stderr("No finalised run found\n");
    return 2;
  }
  const ids = values["all-pending"] ? pendingReviews(run.manifest) : positionals;
  if (ids.length === 0) {
    if (values["all-pending"]) {
      io.stdout("No pending reviews\n");
      return 0;
    }
    throw new TypeError(`${action} expects at least one check id (or --all-pending)`);
  }

  const { manifest, lines } = await applyReviewActions({
    rootDir,
    config,
    runDir: run.dir,
    manifest: run.manifest,
    action,
    checkIds: ids,
    by,
    ...(values.reason !== undefined ? { reason: values.reason } : {}),
  });
  for (const line of lines) io.stdout(`${line}\n`);
  io.stdout(`Pending reviews: ${manifest.summary.pendingReview}\n`);
  return 0;
}

/** dist/ui/app.js next to the running CLI (bundled chunks may live one level up or down). */
function findAppScript(): string | null {
  for (const candidate of [
    "../ui/app.js",
    "./ui/app.js",
    "../../dist/ui/app.js",
    "../../../dist/ui/app.js",
  ]) {
    const file = fileURLToPath(new URL(candidate, import.meta.url));
    if (existsSync(file)) return file;
  }
  return null;
}

function openInBrowser(url: string): void {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  const child = spawn(command, args as string[], { stdio: "ignore", detached: true });
  child.on("error", () => undefined);
  child.unref();
}

async function runMcp(argv: readonly string[], io: CliIo): Promise<number> {
  parseArgs({ args: argv.slice(1), options: {}, allowPositionals: false, strict: true });
  const { config, rootDir } = await loadConfig({ cwd: io.cwd });
  // stdout carries protocol messages only: diagnostics go to stderr.
  io.stderr(`eyeshine MCP server (read-only) for ${rootDir}\n`);
  const output = new Writable({
    write(chunk: Buffer | string, _encoding, done) {
      io.stdout(chunk.toString());
      done();
    },
  });
  const methods = mcpMethods(
    { rootDir, outputDir: config.outputDir, regionsDir: config.regionsDir },
    VERSION,
  );
  await serveStdio(methods, io.stdin ?? process.stdin, output);
  return 0;
}

async function runUi(argv: readonly string[], io: CliIo): Promise<number> {
  const { values } = parseArgs({
    args: argv.slice(1),
    options: { port: { type: "string" }, open: { type: "boolean" }, from: { type: "string" } },
    allowPositionals: false,
    strict: true,
  });
  const port = values.port === undefined ? 0 : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new RangeError("--port must be 0–65535");
  const appScript = findAppScript();
  if (appScript === null)
    throw new Error("The review UI bundle is missing (dist/ui/app.js): build the package first");
  const loaded = await loadConfig({ cwd: io.cwd });
  const { rootDir } = loaded;
  // --from: runs from a CI artifact (directory or ZIP); updates still write baselines into this checkout.
  const source =
    values.from === undefined
      ? null
      : await prepareFrom(values.from, io.cwd, { tempRoot: tmpdir(), unzip: (archive) => readZip(archive) });
  const config = source === null ? loaded.config : { ...loaded.config, outputDir: source.outputDir };
  const reviewer = reviewerName(undefined, io);
  let server: Awaited<ReturnType<typeof startUiServer>>;
  try {
    server = await startUiServer({ rootDir, config, appScript, port, ...(reviewer ? { reviewer } : {}) });
  } catch (error) {
    await source?.cleanup();
    throw error;
  }
  if (source !== null) io.stdout(`Reviewing the runs in ${values.from} (${source.kind})\n`);
  io.stdout(`eyeshine review UI: ${server.url}\n(only this machine can reach it; press Ctrl+C to stop)\n`);
  if (values.open) openInBrowser(server.url);
  await new Promise<void>((resolveStop) => {
    process.once("SIGINT", () => resolveStop());
    process.once("SIGTERM", () => resolveStop());
  });
  await server.close();
  await source?.cleanup();
  return 0;
}
