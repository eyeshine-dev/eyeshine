// Markdown summaries of a run for CI: GitHub job summaries and the sticky pull-request comment.
import { formatCounts, STATUS_ORDER, statusSymbol, unansweredText, warningsOf } from "./messages";
import type { RunManifest } from "./schema/manifest";
import { failingCount } from "./summary";

/** Hidden marker that identifies eyeshine's sticky pull-request comment. */
export const COMMENT_MARKER = "<!-- eyeshine:summary -->";

export interface MarkdownSummaryOptions {
  /** Link to the full report (for example a CI artifact URL). */
  reportUrl?: string;
  /** Link to the questions without a recorded answer (a CI artifact with what `eyeshine record --export` writes). */
  questionsUrl?: string;
  /** Maximum number of rows in the table. Default 50. */
  maxRows?: number;
}

/**
 * Plain text safe to embed in Markdown: "&", "<", ">" become "&amp;", "&lt;", "&gt;"; each of the characters
 * \ ` * _ [ ] ( ) # + ! | ~ is prefixed with a backslash; every "@" is followed by U+200B (zero-width space) so it
 * never mentions anyone; runs of whitespace including line breaks become one space; the result is trimmed.
 * Order: HTML entities first, then backslashes, then "@", then whitespace.
 */
export function escapeMarkdownText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]()#+!|~]/g, (c) => `\\${c}`)
    .replace(/@/g, "@\u200b")
    .replace(/\s+/g, " ")
    .trim();
}

const MAX_WARNINGS = 20;

/**
 * Markdown lines listing the warnings of a run: [] when there are none, else "", `**⚠ <n> warning(s)**`, "", one
 * `- \`<id>\`: <escapeMarkdownText(warning)>` each (at most 20) and, when there are more, `- … and <count> more`.
 */
export function formatWarnings(manifest: RunManifest): string[] {
  const warnings = warningsOf(manifest);
  if (warnings.length === 0) return [];
  const lines = ["", `**⚠ ${warnings.length} warning${warnings.length === 1 ? "" : "s"}**`, ""];
  for (const { id, warning } of warnings.slice(0, MAX_WARNINGS)) {
    lines.push(`- \`${id}\`: ${escapeMarkdownText(warning)}`);
  }
  if (warnings.length > MAX_WARNINGS) lines.push(`- … and ${warnings.length - MAX_WARNINGS} more`);
  return lines;
}

/**
 * Markdown lines saying how to answer, with a model of one's own, the questions that have no recorded answer: [] when
 * there are none, else "", `**❓ <unansweredText>**`, "", where to download them (`questionsUrl`, else the run) and the
 * command.
 */
export function formatUnanswered(manifest: RunManifest, questionsUrl?: string): string[] {
  const text = unansweredText(manifest);
  if (text === "") return [];
  const what = questionsUrl
    ? `[Download the questions](${questionsUrl})`
    : "Download the results of this run (`.eyeshine/runs`)";
  return [
    "",
    `**❓ ${text}**`,
    "",
    `${what} and ask your model on your computer, in the folder of the project. Then commit the answers:`,
    "",
    "```sh",
    "npx eyeshine record --from <downloaded file>",
    "```",
  ];
}

/**
 * Markdown summary of a run. Lines (joined with "\n", output ends with "\n"):
 *
 * 1. Heading `## eyeshine — <icon> <headline>`:
 *    - when `failingCount(summary) > 0`: icon "❌", headline `<that count> failing`;
 *    - else when `pendingReview > 0`: icon "🟡", headline `<pendingReview> pending review`;
 *    - else when `total === 0`: icon "✅", headline `no checks`;
 *    - else icon "✅", headline `all <total> passed`.
 * 2. Empty line, then `formatCounts(summary)` (from "./messages").
 * 3. When `reportUrl` is set: empty line, then `[Open the full report](<reportUrl>)`.
 * 4. When some checks have a status other than "passed": empty line, then the table
 *    `| Status | Check | Details |` / `| --- | --- | --- |` and one row per such check:
 *    `| <statusSymbol(status)> <status> | \`<id>\` | <details> |`
 *    - rows ordered like formatRunSummary: by STATUS_ORDER (from "./messages"), then by id;
 *    - details = the check message with newlines replaced by single spaces and "|" escaped as "\|" ("" when none);
 *      when `review?.required` is true, there is no `review.decision` and the details do not already end with
 *      "needs review", " — needs review" is appended
 *      (the details then start with that text when there is no message: "— needs review" without leading space);
 *    - at most `maxRows` rows; when more exist: empty line, then `… and <count> more`.
 * 5. The questions without a recorded answer (formatUnanswered) and the warnings (formatWarnings).
 */
export function formatMarkdownSummary(manifest: RunManifest, options: MarkdownSummaryOptions = {}): string {
  const s = manifest.summary;
  const failing = failingCount(s);
  const headline =
    failing > 0
      ? `❌ ${failing} failing`
      : s.pendingReview > 0
        ? `🟡 ${s.pendingReview} pending review`
        : s.total === 0
          ? "✅ no checks"
          : `✅ all ${s.total} passed`;
  const lines: string[] = [`## eyeshine — ${headline}`, "", formatCounts(s)];
  if (options.reportUrl) {
    lines.push("", `[Open the full report](${options.reportUrl})`);
  }
  const maxRows = options.maxRows ?? 50;
  const rows = manifest.checks
    .filter((check) => check.status !== "passed")
    .sort((a, b) => {
      const bySeverity = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
      if (bySeverity !== 0) {
        return bySeverity;
      }
      if (a.id !== b.id) {
        return a.id < b.id ? -1 : 1;
      }
      return 0;
    });
  if (rows.length > 0) {
    lines.push("", "| Status | Check | Details |", "| --- | --- | --- |");
    for (const check of rows.slice(0, maxRows)) {
      let details = (check.message ?? "").replace(/\r?\n/g, " ").replaceAll("|", "\\|");
      const review = check.review;
      if (review?.required && !review.decision) {
        // The AI reviewer's message may already say so.
        if (!details.endsWith("needs review"))
          details = details ? `${details} — needs review` : "— needs review";
      }
      lines.push(`| ${statusSymbol(check.status)} ${check.status} | \`${check.id}\` | ${details} |`);
    }
    if (rows.length > maxRows) {
      lines.push("", `… and ${rows.length - maxRows} more`);
    }
  }
  lines.push(...formatUnanswered(manifest, options.questionsUrl), ...formatWarnings(manifest));
  return `${lines.join("\n")}\n`;
}

/** Body of the sticky pull-request comment: `COMMENT_MARKER + "\n" + formatMarkdownSummary(manifest, options)`. */
export function formatPullRequestComment(
  manifest: RunManifest,
  options: MarkdownSummaryOptions = {},
): string {
  return `${COMMENT_MARKER}\n${formatMarkdownSummary(manifest, options)}`;
}
