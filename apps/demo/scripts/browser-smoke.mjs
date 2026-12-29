// Browser smoke test for the CI matrix: runs the demo suite on a browser that has no committed baselines (their
// rendering differs between machines). It captures baselines in place, checks that the suite passes twice on them
// (stable captures) and that AI-free regression variants fail exactly where regressions.json says.
//
//   node scripts/browser-smoke.mjs --runner=playwright --browser=firefox
//   node scripts/browser-smoke.mjs --runner=cypress --browser=electron [--keep]
//
// No AI is involved (DEMO_AI=off): every run uses the baseline clock and promotion, so AI regions see no change, and a
// check that regressions.json expects to be rejected by the AI ends `failed`. Leaving the recorded answers on is not the
// same: a browser that renders like Chrome finds them.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The morning the demo baselines are captured in (see e2e/playwright/support.ts), without the AI layer. */
export const MORNING = { DEMO_AI: "off", DEMO_CLOCK: "2026-12-14T09:30:00+01:00", DEMO_PROMO: "0" };

/** Variants run after the two clean runs: their differences are judged without the AI. */
export const SMOKE_VARIANTS = ["fab-shift", "fab-far", "layout-shift"];

const USAGE = "Usage: browser-smoke.mjs --runner=playwright|cypress --browser=<name> [--keep]";

/**
 * Parses `--runner=<r>` (default "playwright"), `--browser=<b>` (required) and `--keep`.
 * Returns `{ runner, browser, keep }`. Throws `new Error(USAGE)` when the browser is missing or empty, the runner is not
 * "playwright" or "cypress", or an argument is not one of these three.
 */
export function parseArgs(argv) {
  let runner = "playwright";
  let browser = "";
  let keep = false;
  for (const arg of argv) {
    if (arg === "--keep") {
      keep = true;
    } else if (arg.startsWith("--runner=")) {
      runner = arg.slice("--runner=".length);
    } else if (arg.startsWith("--browser=")) {
      browser = arg.slice("--browser=".length);
    } else {
      throw new Error(USAGE);
    }
  }
  if (browser === "" || (runner !== "playwright" && runner !== "cypress")) throw new Error(USAGE);
  return { runner, browser, keep };
}

/**
 * Checks expected to fail for `variant`, as `{ [checkId]: "failed" }` with keys sorted.
 * - `regressions` is regressions.json, `overrides` is regressions.<runner>.json or undefined.
 * - Unknown variant (not in regressions.variants) → throws `new Error("Unknown variant: <variant>")`.
 * - Candidate ids: the keys of `regressions.variants[variant].expect` and of `overrides?.variants?.[variant]?.expect`.
 * - For each id, value = the override's value when present, else the base value; a value is a status or an array of
 *   statuses. When it allows "passed", the check is expected to pass (not listed); otherwise it is listed as "failed".
 */
export function smokeExpectations(regressions, overrides, variant) {
  const base = regressions.variants?.[variant];
  if (base === undefined) throw new Error(`Unknown variant: ${variant}`);
  const baseExpect = base.expect ?? {};
  const overrideExpect = overrides?.variants?.[variant]?.expect ?? {};
  const ids = [...new Set([...Object.keys(baseExpect), ...Object.keys(overrideExpect)])].sort();
  const expected = {};
  for (const id of ids) {
    const value = Object.hasOwn(overrideExpect, id) ? overrideExpect[id] : baseExpect[id];
    const allowed = Array.isArray(value) ? value : [value];
    if (!allowed.includes("passed")) expected[id] = "failed";
  }
  return expected;
}

/**
 * Problems of a run, as strings, in this order:
 * - for each check of `checks` (manifest order): want = expected[check.id] ?? "passed"; when check.status !== want →
 *   `<id>: <status> (expected <want>)`
 * - for each id of `expected` (sorted) that is not among the checks → `<id>: missing (expected failed)`
 */
export function statusProblems(expected, checks) {
  const problems = [];
  for (const check of checks) {
    const want = expected[check.id] ?? "passed";
    if (check.status !== want) problems.push(`${check.id}: ${check.status} (expected ${want})`);
  }
  const seen = new Set(checks.map((check) => check.id));
  for (const id of Object.keys(expected).sort()) {
    if (!seen.has(id)) problems.push(`${id}: missing (expected failed)`);
  }
  return problems;
}

/**
 * Command of one run: `{ args, env }` for `pnpm <args>` (DEMO_VARIANT is added by the caller).
 * phase "baselines" writes every baseline, phase "run" writes none.
 * - playwright: args `["exec", "playwright", "test", "--project", browser, "--reporter=null,eyeshine/playwright/reporter",
 *   "--update-snapshots=all" | "--update-snapshots=none"]`, env `{ ...MORNING, DEMO_BROWSERS: browser, EYESHINE_UPDATE:
 *   "all" | "none" }`
 * - cypress: args `["exec", "cypress", "run", "--browser", browser]`, env `{ ...MORNING, TZ: "Europe/Madrid", LANG:
 *   "en_GB.UTF-8", EYESHINE_UPDATE: "all" | "none" }`
 * - other runner → throws `new Error("Unknown runner: <runner>")`
 */
export function smokeCommand(runner, browser, phase) {
  const update = phase === "baselines" ? "all" : "none";
  if (runner === "playwright") {
    return {
      args: [
        "exec",
        "playwright",
        "test",
        "--project",
        browser,
        "--reporter=null,eyeshine/playwright/reporter",
        `--update-snapshots=${update}`,
      ],
      env: { ...MORNING, DEMO_BROWSERS: browser, EYESHINE_UPDATE: update },
    };
  }
  if (runner === "cypress") {
    return {
      args: ["exec", "cypress", "run", "--browser", browser],
      env: { ...MORNING, TZ: "Europe/Madrid", LANG: "en_GB.UTF-8", EYESHINE_UPDATE: update },
    };
  }
  throw new Error(`Unknown runner: ${runner}`);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function latestManifest() {
  const file = join(root, ".eyeshine", "latest.json");
  if (!existsSync(file)) return null;
  const latest = JSON.parse(readFileSync(file, "utf8"));
  return JSON.parse(readFileSync(join(root, ".eyeshine", latest.manifest), "utf8"));
}

/**
 * Runs the smoke test and returns the exit code (0 = no problem). Steps, each a `pnpm` run in the demo directory with
 * `{ ...process.env, ...command.env, DEMO_VARIANT: <variant or ""> }` and stdio inherited:
 * 1. "baselines" phase, variant "": every check of the new run must be "new" or "passed".
 * 2. "run" phase, variant "", twice ("stable 1", "stable 2"): statusProblems({}, checks).
 * 3. "run" phase for each SMOKE_VARIANTS entry: statusProblems(smokeExpectations(regressions, overrides, variant), checks).
 * After each run the latest manifest must exist and have a runId different from the previous run's (else the problem
 * `<step>: no new run`). Prints `✓ <step>` or `✗ <step>` followed by its problems indented by two spaces, then
 * `browser smoke (<runner>/<browser>): <n> steps, <p> problem(s)`. Finally, unless `--keep`, deletes the entries of
 * eyeshine/baselines that did not exist before step 1.
 */
export function main(argv = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  const { runner, browser, keep } = parsed;

  const regressions = JSON.parse(readFileSync(join(root, "regressions.json"), "utf8"));
  const overridesFile = join(root, `regressions.${runner}.json`);
  const overrides = existsSync(overridesFile) ? JSON.parse(readFileSync(overridesFile, "utf8")) : undefined;

  const baselinesDir = join(root, "eyeshine", "baselines");
  const before = existsSync(baselinesDir) ? readdirSync(baselinesDir) : [];

  const steps = [
    { name: "baselines", phase: "baselines", variant: "", expected: {} },
    { name: "stable 1", phase: "run", variant: "", expected: {} },
    { name: "stable 2", phase: "run", variant: "", expected: {} },
    ...SMOKE_VARIANTS.map((variant) => ({
      name: variant,
      phase: "run",
      variant,
      expected: smokeExpectations(regressions, overrides, variant),
    })),
  ];

  let previousRunId = latestManifest()?.run?.id ?? null;
  const problems = [];
  for (const step of steps) {
    const command = smokeCommand(runner, browser, step.phase);
    spawnSync("pnpm", command.args, {
      cwd: root,
      env: { ...process.env, ...command.env, DEMO_VARIANT: step.variant },
      stdio: "inherit",
    });
    const manifest = latestManifest();
    const stepProblems = [];
    if (manifest === null || manifest.run.id === previousRunId) {
      stepProblems.push(`${step.name}: no new run`);
    } else if (manifest.checks.length === 0) {
      previousRunId = manifest.run.id;
      stepProblems.push(`${step.name}: the run has no checks`);
    } else {
      previousRunId = manifest.run.id;
      if (step.phase === "baselines") {
        for (const check of manifest.checks) {
          if (check.status !== "new" && check.status !== "passed") {
            stepProblems.push(`${check.id}: ${check.status} (expected new or passed)`);
          }
        }
      } else {
        stepProblems.push(...statusProblems(step.expected, manifest.checks));
      }
    }
    problems.push(...stepProblems);
    console.log(`${stepProblems.length === 0 ? "✓" : "✗"} ${step.name}`);
    for (const problem of stepProblems) console.log(`  ${problem}`);
  }
  console.log(`browser smoke (${runner}/${browser}): ${steps.length} steps, ${problems.length} problem(s)`);

  if (!keep && existsSync(baselinesDir)) {
    for (const entry of readdirSync(baselinesDir)) {
      if (!before.includes(entry)) {
        rmSync(join(baselinesDir, entry), { recursive: true, force: true });
      }
    }
  }
  return problems.length > 0 ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main());
