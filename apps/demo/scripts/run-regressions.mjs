// Runs the demo suite once per regression variant and checks the status of every check against regressions.json.
//
//   pnpm e2e:regressions                 all variants
//   pnpm e2e:regressions price-change    selected variants
//   pnpm e2e:regressions --report        only print the observed statuses (no expectations)
//   pnpm cy:regressions                  the same with the Cypress suite (--runner=cypress)
//
// A check that is not listed for a variant must still pass (`passed`, or `ai-rescued` when expected anyway).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const defaultRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Reads the latest finalized run, or null when no run has been finalized.
 * @param {string} root
 * @param {(path: string) => string} read
 * @param {(path: string) => boolean} exists
 * @returns {{ run: { id: string }, checks: Array<unknown> } | null}
 */
function latestManifest(root, read, exists) {
  const latestFile = join(root, ".eyeshine", "latest.json");
  if (!exists(latestFile)) return null;
  const latest = JSON.parse(read(latestFile));
  const manifestFile = join(root, ".eyeshine", latest.manifest);
  return exists(manifestFile) ? JSON.parse(read(manifestFile)) : null;
}

/**
 * Returns why a variant did not produce a usable regression run, or null.
 * A non-zero runner status is not itself an error: expected visual regressions can make Playwright fail, while the
 * manifest is authoritative. A missing or stale manifest, and a manifest with no checks, are always errors.
 * @param {{ variant: string, run: { error?: Error, status?: number | null }, previousRunId: string | null, manifest: { run: { id: string }, checks: Array<unknown> } | null }} input
 * @returns {string | null}
 */
export function regressionRunProblem({ variant, run, previousRunId, manifest }) {
  if (run.error) return `${variant}: ${run.error.message}`;
  if (manifest === null) return `${variant}: no run manifest was produced`;
  if (manifest.run.id === previousRunId) return `${variant}: no new run was recorded`;
  if (manifest.checks.length === 0) return `${variant}: the run has no checks`;
  return null;
}

function matches(expected, status) {
  const allowed = Array.isArray(expected) ? expected : [expected];
  return allowed.includes(status);
}

/**
 * Runs the selected regression variants and returns a process exit code.
 * `io` allows tests to replace process spawning and filesystem access without running browsers.
 * @param {string[]} [argv]
 * @param {string} [root]
 * @param {{ read?: (path: string) => string, exists?: (path: string) => boolean, spawn?: typeof spawnSync }} [io]
 * @returns {number}
 */
export function main(argv = process.argv.slice(2), root = defaultRoot, io = {}) {
  const read = io.read ?? ((path) => readFileSync(path, "utf8"));
  const exists = io.exists ?? existsSync;
  const spawn = io.spawn ?? spawnSync;
  const expectations = JSON.parse(read(join(root, "regressions.json")));
  const reportOnly = argv.includes("--report");
  const runner = argv.includes("--runner=cypress") ? "cypress" : "playwright";
  const selected = argv.filter((a) => !a.startsWith("--"));
  // Each runner has its own expectations where its renderer differs (`regressions.cypress.json` overrides per check).
  const overridesFile = join(root, `regressions.${runner}.json`);
  const overrides = exists(overridesFile) ? JSON.parse(read(overridesFile)).variants : {};
  const command =
    runner === "cypress"
      ? ["exec", "cypress", "run", "--browser", "chrome"]
      : [
          "exec",
          "playwright",
          "test",
          "--update-snapshots=none",
          "--reporter=null,eyeshine/playwright/reporter",
        ];
  const runnerEnv =
    runner === "cypress" ? { TZ: "Europe/Madrid", LANG: "en_GB.UTF-8", EYESHINE_UPDATE: "none" } : {};
  const variants = selected.length > 0 ? selected : Object.keys(expectations.variants);

  let previousRunId = latestManifest(root, read, exists)?.run.id ?? null;
  let failures = 0;
  const rows = [];
  for (const variant of variants) {
    const spec = expectations.variants[variant];
    if (!spec) {
      console.error(`Unknown variant: ${variant}`);
      return 2;
    }
    const run = spawn("pnpm", command, {
      cwd: root,
      env: { ...process.env, ...runnerEnv, DEMO_VARIANT: variant },
      encoding: "utf8",
    });
    const manifest = latestManifest(root, read, exists);
    const problem = regressionRunProblem({ variant, run, previousRunId, manifest });
    if (manifest) previousRunId = manifest.run.id;
    if (problem) {
      console.error(`✗ ${problem}`);
      const output = [run.stdout, run.stderr]
        .filter((value) => typeof value === "string" && value.trim())
        .join("\n")
        .trim();
      if (output) console.error(output);
      return 1;
    }
    for (const check of manifest.checks) {
      const expected =
        overrides[variant]?.expect?.[check.id] ?? spec.expect[check.id] ?? expectations.default;
      const ok = reportOnly || matches(expected, check.status);
      if (!ok) failures++;
      rows.push({ variant, id: check.id, status: check.status, expected, ok, message: check.message ?? "" });
    }
    const listed = Object.keys(spec.expect).filter((id) => !manifest.checks.some((c) => c.id === id));
    for (const id of listed) {
      failures++;
      rows.push({
        variant,
        id,
        status: "missing",
        expected: spec.expect[id],
        ok: false,
        message: "check did not run",
      });
    }
  }

  for (const row of rows) {
    const mark = reportOnly ? "·" : row.ok ? "✓" : "✗";
    const expected = Array.isArray(row.expected) ? row.expected.join("|") : row.expected;
    console.log(
      `${mark} ${row.variant.padEnd(13)} ${row.id.padEnd(72)} ${row.status.padEnd(12)} (expected ${expected})`,
    );
    if (!row.ok || reportOnly) console.log(`    ${row.message.slice(0, 220)}`);
  }
  console.log(
    reportOnly
      ? `\n${rows.length} checks observed`
      : `\n${rows.length - failures}/${rows.length} checks as expected`,
  );
  return failures > 0 ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main();
}
