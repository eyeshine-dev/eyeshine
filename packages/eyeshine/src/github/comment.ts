// Body of the sticky pull-request comment: results, the AI's full explanations, the baseline / actual / diff images
// and review checkboxes. AI text is untrusted (a page can try to steer the model), so it is always rendered as
// plain text.
import { DECISION_LABELS } from "../core/decision-labels";
import { escapeMarkdownText, formatUnanswered, formatWarnings } from "../core/markdown-summary";
import { formatCounts, STATUS_ORDER, statusSymbol } from "../core/messages";
import type { CheckResult, RunManifest, RunSummary } from "../core/schema/manifest";
import { failingCount } from "../core/summary";
import { HELP_END, HELP_START } from "./history";
import type { PrDecision } from "./metadata";
import { decisionFor } from "./review-plan";

export { escapeMarkdownText };

/** Image URLs of one check (https only). */
export interface CheckImageUrls {
  baseline?: string;
  actual?: string;
  diff?: string;
}

export interface PrCommentInput {
  reportUrl?: string;
  /** Link to the questions without a recorded answer. */
  questionsUrl?: string;
  /** Number of the pull request, for the command that answers those questions. */
  pullRequest?: number;
  /** Commit that the run tested. */
  sha?: string;
  /** What changed since the previous results (history.ts); "" or missing when there is nothing to say. */
  since?: string;
  /** The baselines accepted in the pull request (accepted.ts); "" or missing when there are none. */
  acceptedList?: string;
  /** Image URLs by check id. */
  images?: Readonly<Record<string, CheckImageUrls>>;
  /** Checks that can be reviewed from the pull request (checkId + evidenceHash). */
  reviewable: readonly { checkId: string; evidenceHash: string }[];
  decisions: readonly PrDecision[];
  /** Maximum number of check sections. Default 20. */
  maxChecks?: number;
  /** Checks whose capture can be accepted as the new baseline from the pull request. Default none. */
  updatable?: readonly { checkId: string }[];
}

/**
 * Review state of a reviewable check: "⏳ awaiting review" when there is no decision, else
 * "✅ approved by `<by>`" / "❌ rejected by `<by>`" for the decision's action.
 */
export function reviewStateText(decision: PrDecision | undefined): string {
  if (decision === undefined) {
    return "⏳ awaiting review";
  }
  return decision.action === "approve"
    ? `✅ approved by \`${decision.by}\``
    : `❌ rejected by \`${decision.by}\``;
}

/** Review state of a check whose capture was committed as the new baseline: the next run says how it ends. */
export function newBaselineStateText(by: string): string {
  return `🔄 approved as the new baseline by \`${by}\``;
}

/** HTML-escape a value for use inside an attribute: "&", "<", ">" and the double quote become entities. */
function escapeHtmlAttribute(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Label of each AI verdict kind in the comment. */
const VERDICT_LABELS: Readonly<Record<"explain" | "region" | "rescue", string>> = {
  rescue: "whole image",
  region: "region",
  explain: "change",
};

/** Image kinds in table order and their column headers. */
const IMAGE_KINDS = ["baseline", "actual", "diff"] as const;
const IMAGE_LABELS: Readonly<Record<(typeof IMAGE_KINDS)[number], string>> = {
  baseline: "Baseline",
  actual: "Actual",
  diff: "Differences",
};

/**
 * Heading of the comment: the title (`## eyeshine — <headline>`, see renderPrComment), an empty line and the counts.
 */
function headingOf(summary: RunSummary): string {
  const failing = failingCount(summary);
  let headline: string;
  if (failing > 0) {
    headline = `❌ ${failing} failing`;
  } else if (summary.pendingReview > 0) {
    headline = `🟡 ${summary.pendingReview} pending review`;
  } else if (summary.total === 0) {
    headline = "✅ no checks";
  } else {
    headline = `✅ all ${summary.total} passed`;
  }
  return `## eyeshine — ${headline}\n\n${formatCounts(summary)}`;
}

/**
 * The counts of a run with the decisions made in the pull request: `pendingReview` = entries without a decision,
 * `rejected` = entries rejected (left out when there are none).
 */
export function summaryWithDecisions(
  summary: RunSummary,
  entries: readonly { checkId: string; evidenceHash: string }[],
  decisions: readonly PrDecision[],
): RunSummary {
  const actions = entries.map((entry) => decisionFor(entry, decisions)?.action);
  const { rejected: _, ...counts } = summary;
  const rejected = actions.filter((action) => action === "reject").length;
  return {
    ...counts,
    pendingReview: actions.filter((action) => action === undefined).length,
    ...(rejected > 0 ? { rejected } : {}),
  };
}

/**
 * The comment with its heading rewritten for `summary`; unchanged when it has no heading. A title that says that a
 * baseline is being tested (setBaselineTitle) stays, and only the counts change: "all passed" would be about results that
 * are not the ones of the last commit.
 */
export function setHeading(body: string, summary: RunSummary): string {
  return body.replace(/^(## eyeshine — [^\r\n]*)\r?\n\r?\n[^\r\n]*/m, (_, title: string) =>
    title.startsWith("## eyeshine — 🔄") ? `${title}\n\n${formatCounts(summary)}` : headingOf(summary),
  );
}

/** The comment with its title (only that line) saying what happened to a baseline and what the tests are waiting for. */
export function setBaselineTitle(body: string, text: string): string {
  return body.replace(/^## eyeshine — [^\r\n]*/m, () => `## eyeshine — 🔄 ${text}`);
}

/**
 * What each box does and the commands that do the same. With `update` (the capture can be committed) and `review` (an
 * AI-rescued change can be approved or rejected) it explains when to use each approval, because only one of them lasts.
 */
function helpLines(update: boolean, review: boolean): string[] {
  const people = "Only people with write access decide; the AI never does.";
  const commit = "The capture is committed to this branch and the visual tests run again.";
  if (!review) {
    return [
      "",
      `**${DECISION_LABELS.update}** (or \`/eyeshine update <check-id>\`): ${lowerFirst(commit)} ${people}`,
      "",
      "**Changed your mind?** Untick the box, or comment `/eyeshine undo <check-id>`: another commit puts the previous " +
        "baseline back.",
    ];
  }
  return [
    "",
    update
      ? `- **New baseline:** for a change that stays. ${commit}`
      : "- **New baseline:** for a change that stays. Run `eyeshine update <check-id>` and push the new picture.",
    "- **Only this time:** for a one-off difference. The decision is kept in this pull request; if the difference is " +
      "still there, the next one asks again.",
    "",
    "**Changed your mind?** Untick the box, or tick another one. If it was a new baseline, another commit puts the " +
      "previous one back.",
    "",
    `Or comment ${update ? "`/eyeshine update <check-id>`, " : ""}\`/eyeshine approve\` (every pending change, only ` +
      "this time), `/eyeshine approve <check-id>`, `/eyeshine reject <check-id> -- <reason>` or " +
      "`/eyeshine undo <check-id>`. " +
      people,
  ];
}

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * Comment body (lines joined with "\n", ending with "\n"):
 *
 * 1. `## eyeshine — <headline>`: "❌ <n> failing" when failingCount(summary) > 0, else "🟡 <pendingReview>
 *    pending review" when pendingReview > 0, else "✅ no checks" when total is 0, else "✅ all <total> passed";
 *    then "", formatCounts(summary); then "" and, joined with " · ", `[Open the full report](<reportUrl>)` when reportUrl
 *    and `Commit <first 7 of sha>` when sha; then "", `since` when it is not empty.
 * 2. One section per check whose status is not "passed", ordered by STATUS_ORDER then id, at most maxChecks:
 *    "", `<details open>`, `<summary><statusSymbol> <code><id></code> · <status></summary>`, ""
 *    - when the status is not "ai-rescued", or no AI verdict says why it is, and the check has a message: `**Result:** <escapeMarkdownText(message)>`, ""
 *    - for each AI verdict, in order, but the ones without a recorded answer: `**AI (<what>):** <text>`, "" where what = "whole image" (rescue), "region"
 *      (region) or "change" (explain), and text = `request failed — <escapeMarkdownText(error)>` when the verdict has an
 *      error, else `<escapeMarkdownText(explanation)>` + ` _(confidence <confidence.toFixed(2)>)_` when defined
 *    - images, when some https URL exists for the check (URLs not starting with "https://" are ignored): a table with
 *      one column per present image in the order baseline, actual, diff — header `| Baseline | Actual | Differences |`
 *      (only the present ones), alignment row `| :-: |` per column, then one row of cells
 *      `<a href="<url>"><img src="<url>" width="260" alt="<baseline|actual|diff>"></a>` with the URL HTML-escaped
 *      (& < > " → &amp; &lt; &gt; &quot;), then ""
 *    - when the check is reviewable: `**Review:** <reviewStateText(decision)> <!-- eyeshine:state:<id> -->`, ""
 *    - one list with a box per decision, labelled with DECISION_LABELS, then "":
 *      `- [ ] <update> <!-- eyeshine:update:<id> -->` when the check is in `updatable`;
 *      `- [<a>] <approve> <!-- eyeshine:approve:<id> -->` and `- [<r>] <reject> <!-- eyeshine:reject:<id> -->` when it is
 *      reviewable, where <a> / <r> is "x" when the decision is approve / reject, else " " (the boxes mirror the
 *      decision, decisionFor(entry, decisions))
 *    - `</details>`
 *    Sections are always open: a folded one, with its boxes inside, was missed.
 * 3. When more checks than maxChecks: "", `… and <n> more checks: see the job summary or the report.`
 * 4. `acceptedList`, the questions without a recorded answer (formatUnanswered; between HELP_START and HELP_END, because
 *    they only make sense in the last comment) and the warnings of the run (formatWarnings).
 * 5. When something can be decided, what the boxes do (helpLines), between HELP_START and HELP_END.
 */
export function renderPrComment(manifest: RunManifest, input: PrCommentInput): string {
  const { summary } = manifest;
  const updatable = input.updatable ?? [];
  const lines: string[] = [];

  lines.push(headingOf(summary));
  const facts = [
    ...(input.reportUrl !== undefined ? [`[Open the full report](${input.reportUrl})`] : []),
    ...(input.sha !== undefined ? [`Commit ${input.sha.slice(0, 7)}`] : []),
  ];
  if (facts.length > 0) lines.push("", facts.join(" · "));
  if (input.since) lines.push("", input.since);

  const maxChecks = input.maxChecks ?? 20;
  const rows: CheckResult[] = manifest.checks
    .filter((check) => check.status !== "passed")
    .sort((a, b) => {
      const bySeverity = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
      if (bySeverity !== 0) {
        return bySeverity;
      }
      return a.id < b.id ? -1 : 1;
    });
  for (const check of rows.slice(0, maxChecks)) {
    const entry = input.reviewable.find((r) => r.checkId === check.id);
    const decision = entry === undefined ? undefined : decisionFor(entry, input.decisions);
    lines.push(
      "",
      "<details open>",
      `<summary>${statusSymbol(check.status)} <code>${check.id}</code> · ${check.status}</summary>`,
      "",
    );
    const rescued = check.ai?.verdicts.some((verdict) => verdict.kind === "rescue") ?? false;
    if ((check.status !== "ai-rescued" || !rescued) && check.message !== undefined) {
      lines.push(`**Result:** ${escapeMarkdownText(check.message)}`, "");
    }
    for (const verdict of check.ai?.verdicts ?? []) {
      if (verdict.unanswered) continue; // The result already says that nobody has recorded the answer.
      let text: string;
      if (verdict.error !== undefined) {
        text = `request failed — ${escapeMarkdownText(verdict.error)}`;
      } else {
        text = escapeMarkdownText(verdict.explanation);
        if (verdict.confidence !== undefined) {
          text += ` _(confidence ${verdict.confidence.toFixed(2)})_`;
        }
      }
      lines.push(`**AI (${VERDICT_LABELS[verdict.kind]}):** ${text}`, "");
    }
    const urls = input.images?.[check.id];
    const kinds = IMAGE_KINDS.filter((kind) => urls?.[kind]?.startsWith("https://"));
    if (kinds.length > 0) {
      lines.push(`| ${kinds.map((kind) => IMAGE_LABELS[kind]).join(" | ")} |`);
      lines.push(`| ${kinds.map(() => ":-:").join(" | ")} |`);
      lines.push(
        `| ${kinds
          .map((kind) => {
            const url = escapeHtmlAttribute(urls?.[kind] ?? "");
            return `<a href="${url}"><img src="${url}" width="260" alt="${kind}"></a>`;
          })
          .join(" | ")} |`,
      );
      lines.push("");
    }
    const boxes = updatable.some((u) => u.checkId === check.id)
      ? [`- [ ] ${DECISION_LABELS.update} <!-- eyeshine:update:${check.id} -->`]
      : [];
    if (entry !== undefined) {
      // The boxes mirror the decision: the chosen one stays ticked.
      const mark = (action: "approve" | "reject") => (decision?.action === action ? "x" : " ");
      lines.push(`**Review:** ${reviewStateText(decision)} <!-- eyeshine:state:${check.id} -->`, "");
      boxes.push(
        `- [${mark("approve")}] ${DECISION_LABELS.approve} <!-- eyeshine:approve:${check.id} -->`,
        `- [${mark("reject")}] ${DECISION_LABELS.reject} <!-- eyeshine:reject:${check.id} -->`,
      );
    }
    if (boxes.length > 0) lines.push(...boxes, "");
    lines.push("</details>");
  }
  if (rows.length > maxChecks) {
    lines.push("", `… and ${rows.length - maxChecks} more checks: see the job summary or the report.`);
  }
  if (input.acceptedList) lines.push("", input.acceptedList);
  const unanswered = formatUnanswered(manifest, {
    ...(input.questionsUrl !== undefined ? { questionsUrl: input.questionsUrl } : {}),
    ...(input.pullRequest !== undefined ? { pullRequest: input.pullRequest } : {}),
    updatable: updatable.length > 0,
  });
  if (unanswered.length > 0) lines.push("", HELP_START, ...unanswered, HELP_END);
  lines.push(...formatWarnings(manifest));
  if (input.reviewable.length > 0 || updatable.length > 0) {
    lines.push("", HELP_START, ...helpLines(updatable.length > 0, input.reviewable.length > 0), HELP_END);
  }
  return `${lines.join("\n")}\n`;
}
