// Builds the AI evaluation dataset (eval/dataset.json) from the demo: runs the suite once normally and once per
// regression variant (replaying recorded AI answers), and turns every AI verdict into a labelled case.
//
//   pnpm eval:dataset     then     pnpm exec eyeshine eval eval/dataset.json --runs 3
//
// Ground truth: a rescue should accept only when the variant's expected status is `ai-rescued` (or `passed`);
// an AI region should accept unless the variant lists it in `brokenRules` (regressions.json).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "eval");
const regressions = JSON.parse(readFileSync(join(root, "regressions.json"), "utf8"));
const ruleFile = JSON.parse(readFileSync(join(root, "e2e", "rules.json"), "utf8"));
const rules = Object.entries(ruleFile)
  .filter(([key]) => !key.startsWith("$"))
  .map(([, rule]) => rule);

const sha = (data) => createHash("sha256").update(data).digest("hex");

/** Rule of a manifest region result (matched by type, name and selector), retargeted to its resolved rect. */
function ruleFor(region) {
  // The project's `ignore` (eyeshine.config.ts) is not in rules.json, and it needs nothing else.
  if (region.type === "ignore") return { type: "ignore", rect: region.rect };
  const rule = rules.find(
    (r) => r.type === region.type && r.name === region.name && r.selector === region.selector,
  );
  if (!rule) throw new Error(`No rule in e2e/rules.json for region ${JSON.stringify(region)}`);
  // The manifest rect already includes the padding.
  const { selector: _selector, padding: _padding, ...rest } = rule;
  return { ...rest, rect: region.rect };
}

// Regenerate only what this script owns (pairs/ and dataset.json): eval/results/ holds measured, committed results.
rmSync(join(outDir, "pairs"), { recursive: true, force: true });
rmSync(join(outDir, "dataset.json"), { force: true });
mkdirSync(join(outDir, "pairs"), { recursive: true });
const cases = [];
const seen = new Set();

for (const variant of ["", ...Object.keys(regressions.variants)]) {
  const spec = regressions.variants[variant] ?? { expect: {}, brokenRules: [] };
  const run = spawnSync(
    "pnpm",
    ["exec", "playwright", "test", "--update-snapshots=none", "--reporter=null,eyeshine/playwright/reporter"],
    {
      cwd: root,
      env: { ...process.env, DEMO_VARIANT: variant, EYESHINE_AI_REPLAY: "replay" },
      encoding: "utf8",
    },
  );
  if (run.error) throw run.error;
  const latest = JSON.parse(readFileSync(join(root, ".eyeshine", "latest.json"), "utf8"));
  const runDir = join(root, ".eyeshine", "runs", latest.runId);
  const manifest = JSON.parse(readFileSync(join(runDir, "manifest.json"), "utf8"));

  for (const check of manifest.checks) {
    const verdicts = check.ai?.verdicts ?? [];
    if (verdicts.length === 0 || !check.artifacts.baseline) continue;
    const expectedStatus = spec.expect[check.id] ?? regressions.default;
    const baseline = readFileSync(join(runDir, check.artifacts.baseline));
    const actual = readFileSync(join(runDir, check.artifacts.actual));
    const pair = sha(Buffer.concat([baseline, actual])).slice(0, 16);
    const regions = check.regions.filter((r) => r.rect !== null).map(ruleFor);

    verdicts.forEach((verdict, index) => {
      if (verdict.kind !== "rescue" && verdict.kind !== "region") return;
      if (seen.has(verdict.cacheKey)) return; // same evidence and prompt already in the dataset
      seen.add(verdict.cacheKey);
      let judge;
      let expected;
      if (verdict.kind === "rescue") {
        judge = "rescue";
        expected = ["ai-rescued", "passed"].includes(expectedStatus) ? "equivalent" : "different";
      } else {
        const region = check.regions.find((r) => r.verdictIndex === index);
        judge = { region: region.name };
        expected = (spec.brokenRules ?? []).includes(region.name) ? "different" : "equivalent";
      }
      mkdirSync(join(outDir, "pairs", pair), { recursive: true });
      copyFileSync(join(runDir, check.artifacts.baseline), join(outDir, "pairs", pair, "baseline.png"));
      copyFileSync(join(runDir, check.artifacts.actual), join(outDir, "pairs", pair, "actual.png"));
      const shortCheck = `${check.id.split("--")[0]}-${check.name.split("--").at(-1)}`;
      cases.push({
        id: `${variant || "normal"}/${shortCheck}/${judge === "rescue" ? "rescue" : judge.region}`,
        description: variant
          ? regressions.variants[variant].description
          : "Normal run: the AI rules see legitimate changes.",
        baseline: `pairs/${pair}/baseline.png`,
        actual: `pairs/${pair}/actual.png`,
        regions,
        judge,
        expected,
      });
    });
  }
}

writeFileSync(
  join(outDir, "dataset.json"),
  `${JSON.stringify(
    {
      version: 1,
      description: "Whisker Café demo: AI rules and rescues on legitimate changes and on real regressions.",
      cases,
    },
    null,
    2,
  )}\n`,
);
const different = cases.filter((c) => c.expected === "different").length;
console.log(
  `eval/dataset.json: ${cases.length} cases (${cases.length - different} equivalent, ${different} different)`,
);
