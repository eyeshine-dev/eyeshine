// Plain-text messages for terminals and CI logs.
import { unansweredKeys } from "./questions";
import type { CheckResult, RunManifest } from "./schema/manifest";

/** Status order used in listings (most severe first). */
export const STATUS_ORDER: readonly CheckResult["status"][] = [
  "error",
  "failed",
  "ai-rejected",
  "ai-rescued",
  "new",
  "passed",
];

/** One-character marker per status: error "!", failed "✗", ai-rejected "✗", ai-rescued "◐", new "+", passed "✓". */
export function statusSymbol(status: CheckResult["status"]): string {
  const symbols: Record<CheckResult["status"], string> = {
    error: "!",
    failed: "✗",
    "ai-rejected": "✗",
    "ai-rescued": "◐",
    new: "+",
    passed: "✓",
  };
  return symbols[status];
}

/**
 * Counts sentence: the non-zero counts of the summary, in the order passed, new, failed, ai-rescued, ai-rejected,
 * error, as "<n> <label>" joined with ", " (labels: "passed", "new", "failed", "ai-rescued", "ai-rejected", "error").
 * Appends " (<n> pending review)" when summary.pendingReview > 0, " (<n> rejected)" when summary.rejected > 0, or both
 * in one pair of parentheses. Returns "no checks" when total is 0.
 * Example: "9 passed, 1 new, 1 failed, 1 ai-rescued (1 pending review)".
 */
export function formatCounts(summary: RunManifest["summary"]): string {
  if (summary.total === 0) {
    return "no checks";
  }
  const entries: ReadonlyArray<[number, string]> = [
    [summary.passed, "passed"],
    [summary.new, "new"],
    [summary.failed, "failed"],
    [summary.aiRescued, "ai-rescued"],
    [summary.aiRejected, "ai-rejected"],
    [summary.error, "error"],
  ];
  const parts: string[] = [];
  for (const [count, label] of entries) {
    if (count > 0) {
      parts.push(`${count} ${label}`);
    }
  }
  const sentence = parts.join(", ");
  const notes: string[] = [];
  if (summary.pendingReview > 0) notes.push(`${summary.pendingReview} pending review`);
  if (summary.rejected) notes.push(`${summary.rejected} rejected`);
  return notes.length > 0 ? `${sentence} (${notes.join(", ")})` : sentence;
}

/** The warnings of the run, with the configuration as `id`, and the ones of every check, in manifest order. */
export function warningsOf(manifest: RunManifest): Array<{ id: string; warning: string }> {
  return [{ id: "eyeshine.config", warnings: manifest.warnings }, ...manifest.checks].flatMap(
    ({ id, warnings }) => (warnings ?? []).map((warning) => ({ id, warning })),
  );
}

/** `"  <symbol> <id>: <message>"`, where message defaults to the status when the check has none. */
export function formatCheckLine(check: CheckResult): string {
  const message = check.message ?? check.status;
  return `  ${statusSymbol(check.status)} ${check.id}: ${message}`;
}

/** "1 question has no recorded answer" / "<n> questions have no recorded answer"; "" when every question has one. */
export function unansweredText(manifest: RunManifest): string {
  const count = unansweredKeys(manifest.checks).length;
  if (count === 0) return "";
  return `${count} ${count === 1 ? "question has" : "questions have"} no recorded answer`;
}

/**
 * Multi-line run summary:
 * - line 1: `eyeshine: <total> check(s) — <formatCounts>` ("check" when total is 1, else "checks");
 * - then one formatCheckLine per check whose status is not "passed", ordered by STATUS_ORDER then id;
 * - then one line `  ⚠ <id>: <warning>` per warning (warningsOf), whatever the status of the check;
 * - then, when some question has no recorded answer, one line `  ? <unansweredText>: ` + how to ask it with
 *   `eyeshine record`, which on CI happens on another computer;
 * - last line: `Run: <runDir>`.
 * Lines are joined with "\n" (no trailing newline).
 */
export function formatRunSummary(manifest: RunManifest, runDir: string): string {
  const total = manifest.summary.total;
  const lines: string[] = [
    `eyeshine: ${total} ${total === 1 ? "check" : "checks"} — ${formatCounts(manifest.summary)}`,
  ];
  const problems = manifest.checks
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
  for (const check of problems) {
    lines.push(formatCheckLine(check));
  }
  for (const { id, warning } of warningsOf(manifest)) lines.push(`  ⚠ ${id}: ${warning}`);
  const unanswered = unansweredText(manifest);
  const { ci } = manifest.run;
  if (unanswered !== "")
    lines.push(
      ci === undefined
        ? `  ? ${unanswered}: ask your model with "eyeshine record"`
        : ci.provider === "github-actions" && ci.pr !== undefined
          ? `  ? ${unanswered}: ask your model, on your computer, with "eyeshine record --pr ${ci.pr}"`
          : `  ? ${unanswered}: download this run and ask your model with "eyeshine record --from <file>"`,
    );
  lines.push(`Run: ${runDir}`);
  return lines.join("\n");
}
