// Release preflight: checks that a version is consistent everywhere and that the npm tarball is complete and clean.
//   node apps/demo/scripts/release-check.mjs      (run from the repository root; exit 1 when a check fails)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const MACHINE_PATH = /(?:\/home\/[A-Za-z0-9._-]+|\/root\/|\/Users\/[A-Za-z0-9._-]+|[A-Za-z]:\\Users\\)/;
const TEXT_EXTENSIONS = /\.(mjs|js|d\.mts|json|map)$/;

/**
 * Escapes the RegExp metacharacters of `s` so it can be embedded safely in a RegExp source.
 * @param {string} s
 * @returns {string}
 */
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Problems with the version (empty array when consistent):
 * - `pkgVersion` must match /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, else "package.json version <v> is not semver"
 * - `versionTs` (the text of src/version.ts) must contain `export const VERSION = "<pkgVersion>";`, else
 *   "src/version.ts does not export VERSION = \"<pkgVersion>\""
 * - `changelog` (CHANGELOG.md text): its FIRST line starting with "## " must be `## <pkgVersion> — <YYYY-MM-DD>`
 *   (em dash U+2014, a date matching /^\d{4}-\d{2}-\d{2}$/), else
 *   "CHANGELOG.md must start with a \"## <pkgVersion> — <date>\" entry"
 * Messages in this order.
 * @param {{ pkgVersion: string, versionTs: string, changelog: string }} input
 * @returns {string[]}
 */
export function checkVersions(input) {
  const { pkgVersion, versionTs, changelog } = input;
  const problems = [];
  if (!SEMVER.test(pkgVersion)) {
    problems.push(`package.json version ${pkgVersion} is not semver`);
  }
  if (!versionTs.includes(`export const VERSION = "${pkgVersion}";`)) {
    problems.push(`src/version.ts does not export VERSION = "${pkgVersion}"`);
  }
  const first = changelog.split("\n").find((l) => l.startsWith("## "));
  const entry = new RegExp(`^## ${escapeRegExp(pkgVersion)} — (\\d{4}-\\d{2}-\\d{2})$`);
  if (first === undefined || !entry.test(first)) {
    problems.push(`CHANGELOG.md must start with a "## ${pkgVersion} — <date>" entry`);
  }
  return problems;
}

/**
 * Problems with the files of `npm pack --dry-run --json` (empty array when fine):
 * - each of "README.md", "LICENSE", "package.json" missing → "missing <name>"
 * - no path starting with "dist/" → "missing dist/"
 * - each path containing ".test." or starting with "src/" → "unexpected file <path>"
 * Messages in this order (missing first, in the order listed; then unexpected files in input order).
 * @param {string[]} paths
 * @returns {string[]}
 */
export function checkPackFiles(paths) {
  const isUnexpected = (p) => p.includes(".test.") || p.startsWith("src/");
  const problems = [];
  for (const required of ["README.md", "LICENSE", "package.json"]) {
    if (!paths.includes(required)) {
      problems.push(`missing ${required}`);
    }
  }
  // A dist path that is itself unexpected (e.g. a test bundle) does not count as shipping dist/.
  if (!paths.some((p) => p.startsWith("dist/") && !isUnexpected(p))) {
    problems.push("missing dist/");
  }
  for (const path of paths) {
    if (isUnexpected(path)) {
      problems.push(`unexpected file ${path}`);
    }
  }
  return problems;
}

/**
 * Problems with file contents (empty array when fine): for each `{ path, text }`, every match of
 * /(?:\/home\/[A-Za-z0-9._-]+|\/root\/|\/Users\/[A-Za-z0-9._-]+|[A-Za-z]:\\Users\\)/ (drive letter, colon, one backslash, Users, one backslash) → "machine path in <path>: <match>"
 * (one message per file: the first match only).
 * @param {Array<{ path: string, text: string }>} files
 * @returns {string[]}
 */
export function checkMachinePaths(files) {
  const problems = [];
  for (const { path, text } of files) {
    const match = text.match(MACHINE_PATH);
    if (match !== null) {
      problems.push(`machine path in ${path}: ${match[0]}`);
    }
  }
  return problems;
}

/**
 * Runs every check for packages/eyeshine (repository root = three levels above this script) with injectable I/O:
 * `run(cmd, args, cwd)` returns stdout (default execFileSync with utf8), `read(path)` returns text (default
 * readFileSync utf8). Steps: read packages/eyeshine/package.json (version), packages/eyeshine/src/version.ts,
 * CHANGELOG.md (root) → checkVersions; `npm pack --dry-run --json` in packages/eyeshine → the paths in `files` of its
 * only package → checkPackFiles; the text of every packed path ending in .mjs, .js, .d.mts, .json or .map, read from
 * packages/eyeshine/<path> → checkMachinePaths. Prints each problem as "✗ <problem>" (console.error) and returns 1, or
 * prints "✓ release check passed (<version>, <n> files)" (console.log) and returns 0.
 * @param {{ run?: (cmd: string, args: string[], cwd: string) => string, read?: (path: string) => string, root?: string }} [io]
 * @returns {number}
 */
export function main(io = {}) {
  const root = io.root ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const run = io.run ?? ((cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8" }));
  const read = io.read ?? ((p) => readFileSync(p, "utf8"));
  const pkgDir = join(root, "packages", "eyeshine");
  const version = JSON.parse(read(join(pkgDir, "package.json"))).version;
  // npm 12 prints an object keyed by package name; earlier versions, an array.
  const [packed] = Object.values(JSON.parse(run("npm", ["pack", "--dry-run", "--json"], pkgDir)));
  const paths = packed.files.map((f) => f.path);
  const texts = paths
    .filter((p) => TEXT_EXTENSIONS.test(p))
    .map((path) => ({ path, text: read(join(pkgDir, path)) }));
  const versionTs = read(join(pkgDir, "src", "version.ts"));
  const changelog = read(join(root, "CHANGELOG.md"));
  const problems = [
    ...checkVersions({ pkgVersion: version, versionTs, changelog }),
    ...checkPackFiles(paths),
    ...checkMachinePaths(texts),
  ];
  if (problems.length > 0) {
    for (const p of problems) {
      console.error(`✗ ${p}`);
    }
    return 1;
  }
  console.log(`✓ release check passed (${version}, ${paths.length} files)`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main();
}
