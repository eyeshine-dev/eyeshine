// Generates VERIFICATION.md (the manual release checklist) from docs/feature-matrix.md.
//   node apps/demo/scripts/verification.mjs           write VERIFICATION.md
//   node apps/demo/scripts/verification.mjs --check   exit 1 when VERIFICATION.md is out of date
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const HEADER = ["Feature", "Demo scenario", "Playwright", "Cypress", "Manual check"];

/**
 * Splits a Markdown table row into its cells: splits on "|" characters not preceded by a backslash, drops the empty
 * pieces before the first and after the last "|", trims each cell and unescapes "\|" to "|".
 * @param {string} line
 * @returns {string[]}
 */
function splitRow(line) {
  return line
    .split(/(?<!\\)\|/)
    .slice(1, -1)
    .map((cell) => cell.trim().replaceAll("\\|", "|"));
}

/**
 * Rows of the feature matrix: the first Markdown table whose header cells are exactly HEADER.
 * - Lines are split on "\n" (a trailing "\r" is removed). The header line is followed by a separator line (cells made
 *   of "-", ":" and spaces), which is skipped; rows continue while lines start with "|".
 * - A row is split on "|" characters not preceded by a backslash; the leading and trailing empty pieces (before the
 *   first and after the last "|") are dropped; each cell is trimmed and "\|" becomes "|".
 * - Every row must have 5 cells, else `Error("Malformed feature matrix row <n>: <line>")` (n = 1-based row number,
 *   line trimmed).
 * - No such table → `Error("Feature matrix table not found")`.
 * @param {string} markdown
 * @returns {Array<{ feature: string, scenario: string, playwright: string, cypress: string, manual: string }>}
 */
export function parseFeatureMatrix(markdown) {
  const lines = markdown.split("\n").map((l) => l.replace(/\r$/, ""));
  let header = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("|")) continue;
    const cells = splitRow(lines[i]);
    if (cells.length === HEADER.length && cells.every((cell, k) => cell === HEADER[k])) {
      header = i;
      break;
    }
  }
  if (header === -1) throw new Error("Feature matrix table not found");
  const rows = [];
  let n = 0;
  for (let j = header + 2; j < lines.length && lines[j].startsWith("|"); j++) {
    const cells = splitRow(lines[j]);
    n += 1;
    if (cells.length !== 5) throw new Error(`Malformed feature matrix row ${n}: ${lines[j].trim()}`);
    rows.push({
      feature: cells[0],
      scenario: cells[1],
      playwright: cells[2],
      cypress: cells[3],
      manual: cells[4],
    });
  }
  return rows;
}

/**
 * The checklist (lines joined with "\n", ending with "\n"):
 *
 *   # Manual verification
 *   (empty)
 *   <!-- Generated from docs/feature-matrix.md by `pnpm verification`. Do not edit by hand. -->
 *   (empty)
 *   Check every item on a fresh clone before a release. Automated coverage is listed for context; the boxes are the
 *   manual checks.
 *   (empty)
 *   ## Setup
 *   (empty)
 *   1. `pnpm install` and `pnpm build` at the repository root.
 *   2. `cd apps/demo`.
 *   3. Playwright: `pnpm exec playwright install chromium`. Cypress: `pnpm exec cypress install` (needs Google Chrome).
 *   4. AI answers are replayed from `eyeshine/cassettes`: no model or API key is needed.
 *   (empty)
 *   ## Checklist (<rows.length> features)
 *
 * then, for each row i (1-based): (empty), `### <i>. <feature>`, (empty), `- Scenario: <scenario>`,
 * `- Playwright: <playwright>`, `- Cypress: <cypress>`, and `- [ ] <manual>` — or, when manual is "" or "—",
 * `- No manual check (covered by the automated tests).`
 * (The "Check every item…" paragraph is one line in the output: "...listed for context; the boxes are the manual checks.")
 * @param {ReturnType<typeof parseFeatureMatrix>} rows
 * @returns {string}
 */
export function renderVerification(rows) {
  const lines = [
    "# Manual verification",
    "",
    "<!-- Generated from docs/feature-matrix.md by `pnpm verification`. Do not edit by hand. -->",
    "",
    "Check every item on a fresh clone before a release. Automated coverage is listed for context; the boxes are the manual checks.",
    "",
    "## Setup",
    "",
    "1. `pnpm install` and `pnpm build` at the repository root.",
    "2. `cd apps/demo`.",
    "3. Playwright: `pnpm exec playwright install chromium`. Cypress: `pnpm exec cypress install` (needs Google Chrome).",
    "4. AI answers are replayed from `eyeshine/cassettes`: no model or API key is needed.",
    "",
    `## Checklist (${rows.length} features)`,
  ];
  rows.forEach((row, index) => {
    lines.push(
      "",
      `### ${index + 1}. ${row.feature}`,
      "",
      `- Scenario: ${row.scenario}`,
      `- Playwright: ${row.playwright}`,
      `- Cypress: ${row.cypress}`,
    );
    if (row.manual === "" || row.manual === "—") {
      lines.push("- No manual check (covered by the automated tests).");
    } else {
      lines.push(`- [ ] ${row.manual}`);
    }
  });
  return `${lines.join("\n")}\n`;
}

/**
 * Reads docs/feature-matrix.md and writes VERIFICATION.md (both relative to the repository root, three levels above
 * this script's directory: apps/demo/scripts/../../.. is the root). With `--check`, compares instead: prints
 * "VERIFICATION.md is out of date: run pnpm verification" to stderr and returns 1 when the file differs or is
 * missing, else returns 0 without writing. Without `--check`, prints "VERIFICATION.md: <n> features" and returns 0.
 * @param {string[]} argv arguments after the script name
 * @param {string} [root] repository root (tests)
 * @returns {Promise<number>}
 */
export async function main(argv, root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")) {
  const matrix = await readFile(join(root, "docs", "feature-matrix.md"), "utf8");
  const rows = parseFeatureMatrix(matrix);
  const text = renderVerification(rows);
  const target = join(root, "VERIFICATION.md");
  if (argv.includes("--check")) {
    let current = "";
    try {
      current = await readFile(target, "utf8");
    } catch {
      current = "";
    }
    if (current === text) return 0;
    console.error("VERIFICATION.md is out of date: run pnpm verification");
    return 1;
  }
  await writeFile(target, text);
  console.log(`VERIFICATION.md: ${rows.length} features`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await main(process.argv.slice(2));
}
