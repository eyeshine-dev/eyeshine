// Run summary counts.
import type { CheckResult, RunSummary } from "./schema/manifest";

/**
 * Counts checks per status. `pendingReview` counts checks with status "ai-rescued", `review.required === true`
 * and no `review.decision`; `rejected` (only when there are any) counts the ones a person rejected.
 */
export function summarize(checks: readonly CheckResult[]): RunSummary {
  const summary: RunSummary = {
    total: 0,
    passed: 0,
    failed: 0,
    new: 0,
    aiRescued: 0,
    aiRejected: 0,
    error: 0,
    pendingReview: 0,
  };
  for (const check of checks) {
    summary.total += 1;
    switch (check.status) {
      case "passed":
        summary.passed += 1;
        break;
      case "failed":
        summary.failed += 1;
        break;
      case "new":
        summary.new += 1;
        break;
      case "ai-rescued":
        summary.aiRescued += 1;
        break;
      case "ai-rejected":
        summary.aiRejected += 1;
        break;
      case "error":
        summary.error += 1;
        break;
    }
    if (check.status === "ai-rescued" && check.review !== undefined && check.review.required === true) {
      if (check.review.decision === undefined) summary.pendingReview += 1;
      else if (check.review.decision.action === "reject") summary.rejected = (summary.rejected ?? 0) + 1;
    }
  }
  return summary;
}

/**
 * Checks that make the run fail: failed, ai-rejected and error, plus the AI-rescued ones a person rejected. Every
 * headline and exit code uses this count, so none of them can call a failing run green.
 */
export function failingCount(summary: RunSummary): number {
  return summary.failed + summary.aiRejected + summary.error + (summary.rejected ?? 0);
}
