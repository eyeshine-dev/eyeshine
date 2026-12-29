// HTML of the AI verdicts and of the review state of a check (static report).
import type { CheckResult, ReviewDecision } from "../core/schema/manifest";
import { escapeHtml } from "./escape";

/**
 * HTML block of the AI verdicts of a check; "" when `check.ai?.verdicts` is missing or empty.
 *
 * Shape (lines joined with "\n"):
 * `<section class="verdicts">`, `<h3>AI verdicts</h3>`, `<ol>`, one `<li>` per verdict in order, `</ol>`, `</section>`.
 *
 * Each `<li>` is a single line: `<li class="verdict verdict-<state>">` + parts + `</li>` where state is "error" when
 * `verdict.error` is set, else "equivalent" when `verdict.equivalent === true`, else "different". Parts, in order:
 * - `<span class="verdict-target"><target></span>`: kind "rescue" → `Whole screenshot`; kind "explain" →
 *   `Area <target.index + 1>`; kind "region" → `Region <label>` where label is, for the region result whose
 *   `verdictIndex` equals the verdict's position: `"<name>"` (in double quotes) when named, else its selector, else
 *   `#<region.index>`; when no region points at the verdict, `#<target.index>` (or `#?` without a target);
 * - `<span class="verdict-decision"><state></span>` (same state as the class);
 * - when `confidence` is defined: `<span class="verdict-confidence"><confidence with 2 decimals></span>`;
 * - when `category` is defined: `<span class="verdict-category"><category></span>`;
 * - `<p class="verdict-explanation"><explanation></p>`;
 * - `<p class="verdict-meta"><provider>/<model>` + ` · <latencyMs> ms` when latencyMs is defined + ` · cached` when
 *   cached is true + `</p>`.
 * Every text value from the manifest is escaped with escapeHtml (the quotes around region names too: `&quot;`).
 */
export function renderVerdicts(check: CheckResult): string {
  const verdicts = check.ai?.verdicts ?? [];
  if (verdicts.length === 0) return "";
  const lines = ['<section class="verdicts">', "<h3>AI verdicts</h3>", "<ol>"];
  for (const [i, verdict] of verdicts.entries()) {
    const state = verdict.error ? "error" : verdict.equivalent === true ? "equivalent" : "different";
    let target: string;
    if (verdict.kind === "rescue") {
      target = "Whole screenshot";
    } else if (verdict.kind === "explain") {
      target = `Area ${(verdict.target?.index ?? 0) + 1}`;
    } else {
      const region = check.regions.find((r) => r.verdictIndex === i);
      if (region) {
        const label =
          region.name !== undefined ? `"${region.name}"` : (region.selector ?? `#${region.index}`);
        target = `Region ${label}`;
      } else {
        target = `Region ${verdict.target ? `#${verdict.target.index}` : "#?"}`;
      }
    }
    const confidence =
      verdict.confidence !== undefined
        ? `<span class="verdict-confidence">${verdict.confidence.toFixed(2)}</span>`
        : "";
    const category =
      verdict.category !== undefined
        ? `<span class="verdict-category">${escapeHtml(verdict.category)}</span>`
        : "";
    const latency = verdict.latencyMs !== undefined ? ` · ${verdict.latencyMs} ms` : "";
    const cached = verdict.cached ? " · cached" : "";
    lines.push(
      `<li class="verdict verdict-${state}"><span class="verdict-target">${escapeHtml(target)}</span><span class="verdict-decision">${state}</span>${confidence}${category}<p class="verdict-explanation">${escapeHtml(verdict.explanation)}</p><p class="verdict-meta">${escapeHtml(`${verdict.provider}/${verdict.model}`)}${latency}${cached}</p></li>`,
    );
  }
  lines.push("</ol>", "</section>");
  return lines.join("\n");
}

/** Decisions in the past tense, in the words of DECISION_LABELS. */
const DECIDED: Readonly<Record<ReviewDecision["action"], string>> = {
  update: "approved as the new baseline",
  approve: "approved only this time",
  reject: "rejected",
};

/**
 * Review state of a check; "" when `check.review?.required` is not true.
 * - pending (no decision): `<p class="review review-pending">Pending review: decide in the review UI, or with
 *   <code>eyeshine update|approve|reject <id></code>.</p>` (on one line, the check id escaped);
 * - decided: `<p class="review review-<action>">Review: <DECIDED[action]> by <by> on <at></p>` with `: <reason>` appended
 *   before `</p>` when a reason exists. All values escaped.
 */
export function renderReview(check: CheckResult): string {
  const review = check.review;
  if (review?.required !== true) return "";
  const decision = review.decision;
  if (!decision) {
    return `<p class="review review-pending">Pending review: decide in the review UI, or with <code>eyeshine update|approve|reject ${escapeHtml(check.id)}</code>.</p>`;
  }
  const reason = decision.reason ? `: ${escapeHtml(decision.reason)}` : "";
  return `<p class="review review-${escapeHtml(decision.action)}">Review: ${DECIDED[decision.action]} by ${escapeHtml(decision.by)} on ${escapeHtml(decision.at)}${reason}</p>`;
}
