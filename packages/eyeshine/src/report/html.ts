// Static HTML report of a run (read-only). report.html lives in the run directory and its images are the files next to it;
// the single-file report carries its images inside, to be sent to somebody or opened from a CI artifact.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { compareIds } from "../core/compare-ids";
import type { CheckResult, CheckStatus, RunManifest } from "../core/schema/manifest";

import { escapeHtml } from "./escape";
import { INDEX_CSS, REPORT_POLICY, REPORT_SCRIPT, renderIndex } from "./navigation";
import { renderReview, renderVerdicts } from "./verdicts";

export { escapeHtml };

/** `src` of the image at a run-relative artifact path; null when the report does not have it. */
type ImageSource = (path: string) => string | null;

/** Status severity, worst first; used to order checks in the report. */
const SEVERITY: Record<CheckStatus, number> = {
  error: 0,
  failed: 1,
  "ai-rejected": 2,
  "ai-rescued": 3,
  new: 4,
  passed: 5,
};

/**
 * Order of checks in the report: by status severity (error, failed, ai-rejected, ai-rescued, new, passed), then id
 * (compareIds).
 * Returns a new array.
 */
export function sortChecks(checks: readonly CheckResult[]): CheckResult[] {
  return [...checks].sort((a, b) => {
    const bySeverity = SEVERITY[a.status] - SEVERITY[b.status];
    return bySeverity !== 0 ? bySeverity : compareIds(a.id, b.id);
  });
}

/**
 * Renders one check as an `<article class="check status-<status>" id="check-<id>">` containing:
 * - a link back to the index, for narrow screens;
 * - an `<h2>` with the escaped check id and a `<span class="badge badge-<status>">` with the status text;
 * - a `<p class="test">` with the escaped test title path joined with " › ";
 * - a `<p class="message">` with the escaped message (omitted when the check has no message);
 * - one `<p class="warning">⚠ <warning></p>` per warning (escaped);
 * - a `<div class="images">` with one `<figure>` per available artifact, in the order baseline, actual, diff, each
 *   `<figure><figcaption>Baseline|Actual|Diff</figcaption><img src="<escaped path>" alt="<caption> of <id>" width="…" height="…" loading="lazy"></figure>`;
 *   the size is the one of the capture, when known: without it, the images that load while somebody jumps to a check
 *   would push it away
 *   (the div is omitted when there are no artifacts). `sourceOf` gives the `src` of each artifact path (default: the path
 *   itself); when it is null for any of them, `<p class="left-out">` replaces the div;
 * - when there are regions: a `<table class="regions">` with header cells Region, Type, Result, Diff and one row per
 *   region (label = name, else selector, else "#<index>"; result "pass"/"fail"; diff = diffRatio × 100 with 2
 *   decimals followed by "%");
 * - the review state (renderReview) and the AI verdicts (renderVerdicts) when present.
 * Every text value coming from the manifest must be escaped.
 */
export function renderCheck(check: CheckResult, sourceOf: ImageSource = (path) => path): string {
  const id = escapeHtml(check.id);
  const status = escapeHtml(check.status);
  const parts: string[] = [];
  parts.push(`<article class="check status-${status}" id="check-${id}">`);
  parts.push('<a class="to-index" href="#index">↑ Index</a>');
  parts.push(`<h2>${id} <span class="badge badge-${status}">${status}</span></h2>`);
  parts.push(`<p class="test">${check.test.titlePath.map(escapeHtml).join(" › ")}</p>`);
  if (check.message !== undefined) {
    parts.push(`<p class="message">${escapeHtml(check.message)}</p>`);
  }
  for (const warning of check.warnings ?? []) {
    parts.push(`<p class="warning">⚠ ${escapeHtml(warning)}</p>`);
  }
  const size = check.image ? ` width="${check.image.width}" height="${check.image.height}"` : "";
  const figures: string[] = [];
  let complete = true;
  for (const [caption, path] of [
    ["Baseline", check.artifacts.baseline],
    ["Actual", check.artifacts.actual],
    ["Diff", check.artifacts.diff],
  ] as const) {
    if (path === undefined) continue;
    const source = sourceOf(path);
    if (source === null) complete = false;
    else {
      figures.push(
        `<figure><figcaption>${caption}</figcaption><img src="${escapeHtml(source)}" alt="${caption} of ${id}"${size} loading="lazy"></figure>`,
      );
    }
  }
  if (!complete) {
    parts.push('<p class="left-out">The images of this check are not in this file. They are in the run.</p>');
  } else if (figures.length > 0) {
    parts.push('<div class="images">');
    parts.push(...figures);
    parts.push("</div>");
  }
  if (check.regions.length > 0) {
    parts.push('<table class="regions">');
    parts.push("<tr><th>Region</th><th>Type</th><th>Result</th><th>Diff</th></tr>");
    for (const region of check.regions) {
      const label = region.name ?? region.selector ?? `#${region.index}`;
      const result = region.passed ? "pass" : "fail";
      const diff = `${(region.diffRatio * 100).toFixed(2)}%`;
      parts.push(
        `<tr><td>${escapeHtml(label)}</td><td>${escapeHtml(region.type)}</td><td>${result}</td><td>${diff}</td></tr>`,
      );
    }
    parts.push("</table>");
  }
  const review = renderReview(check);
  if (review) parts.push(review);
  const verdicts = renderVerdicts(check);
  if (verdicts) parts.push(verdicts);
  parts.push("</article>");
  return parts.join("\n");
}

/** Summary counts to list in the header, with their report labels, in display order. */
const SUMMARY_COUNTS = [
  ["passed", "passed"],
  ["new", "new"],
  ["failed", "failed"],
  ["aiRescued", "ai-rescued"],
  ["aiRejected", "ai-rejected"],
  ["error", "error"],
] as const;

/** Self-contained stylesheet: cards, status colours, side-by-side figures. No external resources. */
const REPORT_CSS = `
*{box-sizing:border-box}
body{margin:0;background:#f6f8fa;color:#1f2328;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.5}
header,main{max-width:1000px;margin:0 auto;padding:16px 24px}
header{background:#fff;border-bottom:1px solid #d0d7de}
h1{margin:0 0 4px;font-size:1.4em}
.summary{margin:8px 0 0}
.count{display:inline-block;margin:0 6px 6px 0;padding:2px 10px;border-radius:999px;background:#dbe7fd;color:#1a4fb8;font-size:.85em;font-weight:600}
.count-passed{background:#d7f0dc;color:#12602a}
.count-failed,.count-error,.count-aiRejected,.count-rejected{background:#fbdcdc;color:#a61b1b}
.count-aiRescued{background:#fdeecd;color:#7a4a00}
.count-pending{background:#eee3fb;color:#5b21b6}
.check{margin:16px 0;padding:16px;background:#fff;border:1px solid #d0d7de;border-left:4px solid #8b949e;border-radius:8px}
.status-passed{border-left-color:#1e7e34}
.status-new{border-left-color:#1a56db}
.status-failed,.status-error,.status-ai-rejected{border-left-color:#c62828}
.status-ai-rescued{border-left-color:#b26a00}
.check h2{margin:0 0 8px;font-size:1.1em}
.badge{display:inline-block;padding:1px 10px;border-radius:999px;background:#57606a;color:#fff;font-size:.75em;font-weight:700;letter-spacing:.02em;vertical-align:middle}
.badge-passed{background:#1e7e34}
.badge-new{background:#1a56db}
.badge-failed,.badge-error,.badge-ai-rejected{background:#c62828}
.badge-ai-rescued{background:#965800}
.test{margin:4px 0;color:#57606a;font-size:.9em}
.message{margin:8px 0;white-space:pre-wrap}
.warning{margin:8px 0;color:#7a4a00}
.images{display:flex;flex-wrap:wrap;gap:12px;margin-top:12px}
figure{margin:0;flex:1 1 260px;min-width:0}
figcaption{margin-bottom:4px;color:#57606a;font-size:.85em}
.images img{max-width:100%;height:auto;border:1px solid #d0d7de;border-radius:4px}
table.regions{margin-top:12px;border-collapse:collapse;font-size:.9em}
.regions th,.regions td{padding:4px 10px;border:1px solid #d0d7de;text-align:left}
.regions th{background:#f6f8fa}
.verdicts{margin:12px 0 0}
.verdicts h3{margin:0 0 6px;font-size:.95em}
.verdicts ol{margin:0;padding-left:20px}
.verdict{margin:6px 0;padding:6px 10px;border-radius:6px;background:#f6f8fa}
.verdict span{display:inline-block;margin-right:8px;font-size:.85em}
.verdict-target{font-weight:700}
.verdict-decision{padding:0 8px;border-radius:999px;color:#fff;background:#57606a}
.verdict-equivalent .verdict-decision{background:#1e7e34}
.verdict-different .verdict-decision{background:#c62828}
.verdict-error .verdict-decision{background:#965800}
.verdict-category,.verdict-confidence,.verdict-meta{color:#57606a}
.verdict p{margin:4px 0}
.verdict-meta{font-size:.8em}
.review{margin:8px 0;padding:6px 10px;border-radius:6px;background:#fdeecd;color:#7a4a00}
.review-approve,.review-update{background:#d7f0dc;color:#12602a}
.review-reject{background:#fbdcdc;color:#a61b1b}
.empty,.left-out{color:#57606a}
${INDEX_CSS}`;

/**
 * Complete HTML document (`<!doctype html>`, `<html lang="en">`, UTF-8 meta, viewport meta) with:
 * - `<title>` = options.title ?? `eyeshine report — <run id>`;
 * - all CSS inside one `<style>` element and one `<script>`, the only one that may run (REPORT_POLICY); nothing external;
 * - a `<header>` with an `<h1>` (same text as the title) and a `<p class="summary">` listing, for every non-zero
 *   summary count, a `<span class="count count-<key>"><n> <label></span>` (keys/labels: passed/passed, new/new,
 *   failed/failed, aiRescued/ai-rescued, aiRejected/ai-rejected, error/error), plus
 *   `<span class="count count-pending"><n> pending review</span>` when pendingReview > 0 and
 *   `<span class="count count-rejected"><n> rejected</span>` when a person rejected some, and one
 *   `<p class="warning">⚠ <warning></p>` per warning of the run;
 * - the index of the checks (renderIndex), when there are several;
 * - a `<main>` with renderCheck for every check in sortChecks order, or `<p class="empty">No checks in this run.</p>`;
 *   `sourceOf` is passed on to it.
 */
export function renderReport(
  manifest: RunManifest,
  options: { title?: string; sourceOf?: ImageSource } = {},
): string {
  const title = escapeHtml(options.title ?? `eyeshine report — ${manifest.run.id}`);
  const summaryParts: string[] = [];
  for (const [key, label] of SUMMARY_COUNTS) {
    const count = manifest.summary[key];
    if (count > 0) {
      summaryParts.push(`<span class="count count-${key}">${count} ${label}</span>`);
    }
  }
  if (manifest.summary.pendingReview > 0) {
    summaryParts.push(
      `<span class="count count-pending">${manifest.summary.pendingReview} pending review</span>`,
    );
  }
  if (manifest.summary.rejected) {
    summaryParts.push(`<span class="count count-rejected">${manifest.summary.rejected} rejected</span>`);
  }
  const sorted = sortChecks(manifest.checks);
  const index = renderIndex(sorted);
  const checks = sorted.map((check) => renderCheck(check, options.sourceOf));
  const mainContent = checks.length > 0 ? checks.join("\n") : '<p class="empty">No checks in this run.</p>';
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="${REPORT_POLICY}">`,
    `<title>${title}</title>`,
    "<style>",
    REPORT_CSS,
    "</style>",
    "</head>",
    "<body>",
    "<header>",
    `<h1>${title}</h1>`,
    `<p class="summary">${summaryParts.join(" ")}</p>`,
    ...(manifest.warnings ?? []).map((warning) => `<p class="warning">⚠ ${escapeHtml(warning)}</p>`),
    "</header>",
    ...(index ? ['<div class="layout">', index] : []),
    "<main>",
    mainContent,
    "</main>",
    ...(index ? ["</div>", `<script>${REPORT_SCRIPT}</script>`] : []),
    "</body>",
    "</html>",
  ].join("\n");
}

/** Bytes of PNG that a single-file report carries: enough for a normal run, and a browser can still open it. */
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/**
 * Writes the report as one HTML file with its images inside, and returns its absolute path. Folders are created.
 *
 * Images are added check by check in the order of the report, so the ones that need attention come first; a check whose
 * images do not fit in `maxImageBytes`, or cannot be read, says that they are in the run. Only files of the run directory
 * are read, whatever the manifest says.
 */
export async function writeSingleFileReport(
  runDir: string,
  manifest: RunManifest,
  file: string,
  maxImageBytes = MAX_IMAGE_BYTES,
): Promise<string> {
  const root = resolve(runDir) + sep;
  const sources = new Map<string, string>();
  let free = maxImageBytes;
  for (const { artifacts } of sortChecks(manifest.checks)) {
    const paths = [artifacts.baseline, artifacts.actual, artifacts.diff].filter((path) => path !== undefined);
    if (!paths.every((path) => resolve(root, path).startsWith(root))) continue;
    const images = await Promise.all(paths.map((path) => readFile(join(root, path)).catch(() => null)));
    const size = images.reduce((sum, image) => sum + (image?.length ?? 0), 0);
    if (images.includes(null) || size > free) continue;
    free -= size;
    for (const [i, path] of paths.entries())
      sources.set(path, `data:image/png;base64,${images[i]?.toString("base64")}`);
  }
  const target = resolve(file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, renderReport(manifest, { sourceOf: (path) => sources.get(path) ?? null }), "utf8");
  return target;
}

/** Writes `<runDir>/report.html` (UTF-8) and returns its absolute path. */
export async function writeReport(runDir: string, manifest: RunManifest): Promise<string> {
  const path = join(runDir, "report.html");
  await writeFile(path, renderReport(manifest), "utf8");
  return path;
}
