// HTML of the review UI views (runs in the browser: no Node imports). Every value from manifests is escaped.

import { DECISION_LABELS } from "../../core/decision-labels";
import type { CheckResult, CheckStatus, RunManifest } from "../../core/schema/manifest";
import { escapeHtml } from "../../report/escape";
import { renderReview, renderVerdicts } from "../../report/verdicts";
import { type RunListItem, type StatusFilter, VIEW_MODES, type ViewMode } from "../types";

/** Labels of the status filters. */
export const FILTER_LABELS: Record<StatusFilter, string> = {
  attention: "Needs attention",
  all: "All",
  error: "Error",
  failed: "Failed",
  "ai-rejected": "AI rejected",
  "ai-rescued": "AI rescued",
  new: "New",
  passed: "Passed",
};

/** Labels of the view modes. */
export const MODE_LABELS: Record<ViewMode, string> = {
  "side-by-side": "Side by side",
  slider: "Slider",
  overlay: "Overlay",
  diff: "Diff",
};

/**
 * URL of a run artifact served by `eyeshine ui`: `/files/runs/<runId>/<artifactPath>` where the run id and every
 * "/"-separated segment of the artifact path are encoded with encodeURIComponent.
 */
export function artifactUrl(runId: string, artifactPath: string): string {
  const encodedPath = artifactPath.split("/").map(encodeURIComponent).join("/");
  return `/files/runs/${encodeURIComponent(runId)}/${encodedPath}`;
}

/** `<span class="badge status-<status>"><status></span>`. */
export function statusBadge(status: CheckStatus): string {
  return `<span class="badge status-${status}">${status}</span>`;
}

/** "#/runs/<runId>" + `?status=<filter>` unless "attention" + `q=<query>` when not empty (URLSearchParams order). */
export function runHref(runId: string, filter: StatusFilter, query: string): string {
  const base = `#/runs/${encodeURIComponent(runId)}`;
  const p = new URLSearchParams();
  if (filter !== "attention") p.set("status", filter);
  if (query !== "") p.set("q", query);
  const qs = p.toString();
  return qs === "" ? base : `${base}?${qs}`;
}

/** "#/runs/<runId>/checks/<checkId>" + `?mode=<mode>` unless "side-by-side". Segments encodeURIComponent'ed. */
export function checkHref(runId: string, checkId: string, mode: ViewMode): string {
  const base = `#/runs/${encodeURIComponent(runId)}/checks/${encodeURIComponent(checkId)}`;
  return mode === "side-by-side" ? base : `${base}?mode=${mode}`;
}

/** "#/runs/<runId>/checks/<checkId>/regions" (region editor), segments encodeURIComponent'ed. */
export function regionsHref(runId: string, checkId: string): string {
  return `#/runs/${encodeURIComponent(runId)}/checks/${encodeURIComponent(checkId)}/regions`;
}

/**
 * Run inbox.
 * - no runs: `<p class="empty">No runs yet. Run your tests, then reload.</p>`
 * - otherwise `<ul class="runs">` … `</ul>` with one `<li class="run"><a href="#/runs/<encoded id>">…</a></li>` per run,
 *   whose link contains `<span class="run-id"><id></span>`, `<span class="run-meta"><runner> · <startedAt></span>` and
 *   the counts: for each of failed, aiRejected, aiRescued, new, error (in this order) with a non-zero value
 *   `<span class="count status-<status>"><n> <status></span>` (status names: failed, ai-rejected, ai-rescued, new,
 *   error); then `<span class="count pending"><n> pending</span>` when pendingReview > 0 and
 *   `<span class="count status-failed"><n> rejected</span>` when a person rejected some; when every check passed
 *   (total > 0 and passed === total) `<span class="count status-passed">all <total> passed</span>`.
 */
export function renderRunList(runs: readonly RunListItem[]): string {
  if (runs.length === 0) {
    return '<p class="empty">No runs yet. Run your tests, then reload.</p>';
  }
  const items = runs.map((run) => {
    const counts: string[] = [];
    const entries: ReadonlyArray<readonly [number, string]> = [
      [run.summary.failed, "failed"],
      [run.summary.aiRejected, "ai-rejected"],
      [run.summary.aiRescued, "ai-rescued"],
      [run.summary.new, "new"],
      [run.summary.error, "error"],
    ];
    for (const [n, status] of entries) {
      if (n > 0) counts.push(`<span class="count status-${status}">${n} ${status}</span>`);
    }
    if (run.summary.pendingReview > 0) {
      counts.push(`<span class="count pending">${run.summary.pendingReview} pending</span>`);
    }
    if (run.summary.rejected) {
      counts.push(`<span class="count status-failed">${run.summary.rejected} rejected</span>`);
    }
    if (run.summary.total > 0 && run.summary.passed === run.summary.total) {
      counts.push(`<span class="count status-passed">all ${run.summary.total} passed</span>`);
    }
    const href = `#/runs/${encodeURIComponent(run.id)}`;
    const meta = `${escapeHtml(run.runner)} · ${escapeHtml(run.startedAt)}`;
    return (
      `<li class="run"><a href="${href}"><span class="run-id">${escapeHtml(run.id)}</span>` +
      `<span class="run-meta">${meta}</span>${counts.join("")}</a></li>`
    );
  });
  return `<ul class="runs">${items.join("")}</ul>`;
}

/**
 * Check list of a run.
 * - `<header class="run-header">` with `<a class="back" href="#/runs">← Runs</a>`, `<h1><run id></h1>` and, when
 *   `manifest.summary.pendingReview` > 0, `<button type="button" data-action="approve-pending">Approve <n> pending only
 *   this time</button>`; then one `<p class="warning">⚠ <warning></p>` per warning of the run.
 * - `<nav class="filters">` with one link per filter in the order attention, all, error, failed, ai-rejected,
 *   ai-rescued, new, passed — the statuses only when their count is > 0 or they are the current filter:
 *   `<a class="filter" href="<runHref(runId, f, query)>" data-filter="<f>"><label> <span>(<count>)</span></a>` with
 *   class "filter active" for the current filter.
 * - `<input type="search" name="q" value="<query>" placeholder="Filter checks" aria-label="Filter checks">`
 * - no visible checks: `<p class="empty">No checks match.</p>`; otherwise `<ul class="checks">` with one
 *   `<li class="check-row status-<status>">` (class " pending" appended when the check is AI-rescued, requires review
 *   and has no decision) containing `<a href="<checkHref(runId, id, "side-by-side")>">` + statusBadge +
 *   `<span class="check-title"><test.titlePath joined with " › "></span>` + (with warnings) `<span class="warning"
 *   title="<warnings joined with a line break>">⚠</span>` + `<span class="check-name"><name>[ · <variant>]</span>` +
 *   `</a></li>`.
 */
export function renderRunView(
  manifest: RunManifest,
  filter: StatusFilter,
  query: string,
  visible: readonly CheckResult[],
  counts: Record<StatusFilter, number>,
): string {
  const runId = manifest.run.id;
  const order: readonly StatusFilter[] = [
    "attention",
    "all",
    "error",
    "failed",
    "ai-rejected",
    "ai-rescued",
    "new",
    "passed",
  ];
  const filters = order
    .filter((f) => f === "attention" || f === "all" || counts[f] > 0 || f === filter)
    .map((f) => {
      const cls = f === filter ? "filter active" : "filter";
      const href = runHref(runId, f, query);
      return `<a class="${cls}" href="${href}" data-filter="${f}">${FILTER_LABELS[f]} <span>(${counts[f]})</span></a>`;
    })
    .join("");
  const approveButton =
    manifest.summary.pendingReview > 0
      ? `<button type="button" data-action="approve-pending">Approve ${manifest.summary.pendingReview} pending only this time</button>`
      : "";
  const header =
    `<header class="run-header"><a class="back" href="#/runs">← Runs</a>` +
    `<h1>${escapeHtml(runId)}</h1>${approveButton}</header>` +
    (manifest.warnings ?? []).map((warning) => `<p class="warning">⚠ ${escapeHtml(warning)}</p>`).join("");
  const rows = visible.map((check) => {
    const review = check.review;
    const pending =
      check.status === "ai-rescued" && review?.required === true && review?.decision === undefined;
    const rowClass = `check-row status-${check.status}${pending ? " pending" : ""}`;
    const href = checkHref(runId, check.id, "side-by-side");
    const title = escapeHtml(check.test.titlePath.join(" › "));
    const warning = check.warnings?.length
      ? `<span class="warning" title="${escapeHtml(check.warnings.join("\n"))}">⚠</span>`
      : "";
    return (
      `<li class="${rowClass}"><a href="${href}">${statusBadge(check.status)}` +
      `<span class="check-title">${title}</span>${warning}` +
      `<span class="check-name">${escapeHtml([check.name, check.variant].filter(Boolean).join(" · "))}</span></a></li>`
    );
  });
  const list =
    rows.length === 0 ? '<p class="empty">No checks match.</p>' : `<ul class="checks">${rows.join("")}</ul>`;
  const search = `<input type="search" name="q" value="${escapeHtml(query)}" placeholder="Filter checks" aria-label="Filter checks">`;
  return `${header}<nav class="filters">${filters}</nav>${search}${list}`;
}

/**
 * Check detail.
 * - `<header class="check-header">` with `<a class="back" href="<runHref(runId, "attention", "")>">← <run id></a>`,
 *   `<h1><check id></h1>`, statusBadge, `<p class="message"><message></p>` when the check has a message,
 *   `<p class="message warning">⚠ <warning></p>` per warning, and
 *   navigation links `<a class="nav prev" href="<checkHref(runId, prev, mode)>">← Previous</a>` /
 *   `<a class="nav next" href="<checkHref(runId, next, mode)>">Next →</a>` when not null.
 * - `<nav class="modes">` with one `<a class="mode" href="<checkHref(runId, id, m)>" data-mode="<m>"><MODE_LABELS[m]></a>`
 *   per VIEW_MODES entry (class "mode active" for the current mode).
 * - `<div class="compare compare-<mode>">` … `</div>`, images from artifactUrl(runId, check.artifacts.<kind>):
 *   - without a baseline artifact: only `<figure><img src="<actual>" alt="Actual"><figcaption>New baseline</figcaption></figure>`
 *     (whatever the mode; nothing when there is no actual either; caption "Actual" when the status is "error");
 *   - side-by-side: `<figure><img src="<baseline>" alt="Baseline"><figcaption>Baseline</figcaption></figure>`, the same
 *     for Actual, and for Diff when a diff artifact exists;
 *   - slider: `<div class="slider" style="--split:50%"><img class="slider-base" src="<baseline>" alt="Baseline">`
 *     `<img class="slider-top" src="<actual>" alt="Actual"><input type="range" min="0" max="100" value="50"`
 *     ` aria-label="Slider position" data-slider></div>`;
 *   - overlay: `<div class="overlay" style="--opacity:0.5"><img src="<baseline>" alt="Baseline"><img class="overlay-top"`
 *     ` src="<actual>" alt="Actual"><input type="range" min="0" max="100" value="50" aria-label="Opacity" data-opacity></div>`;
 *   - diff: the Diff figure, or `<p class="empty">No diff image.</p>`.
 * - renderReview(check) and renderVerdicts(check) (when non-empty).
 * - the mode links are followed, inside the same `<nav class="modes">`, by
 *   `<a class="edit-regions" href="<regionsHref(runId, check.id)>">Edit regions</a>` when the check has an actual
 *   image (artifacts.actual).
 * - decision form, only for statuses failed, ai-rejected and ai-rescued:
 *   `<form class="decide" data-check="<id>">`, `<input name="reason" placeholder="Reason (optional)" aria-label="Reason">`,
 *   then `<button type="submit" name="action" value="<action>"><DECISION_LABELS[action]></button>` for update and,
 *   ai-rescued only, approve and reject; then, ai-rescued only, `<p class="hint">` saying which approval lasts, `</form>`.
 */
export function renderCheckView(
  manifest: RunManifest,
  check: CheckResult,
  mode: ViewMode,
  nav: { prev: string | null; next: string | null },
): string {
  const runId = manifest.run.id;
  const back = `<a class="back" href="${runHref(runId, "attention", "")}">← ${escapeHtml(runId)}</a>`;
  const message = check.message !== undefined ? `<p class="message">${escapeHtml(check.message)}</p>` : "";
  const warnings = (check.warnings ?? [])
    .map((warning) => `<p class="message warning">⚠ ${escapeHtml(warning)}</p>`)
    .join("");
  const prevLink =
    nav.prev !== null ? `<a class="nav prev" href="${checkHref(runId, nav.prev, mode)}">← Previous</a>` : "";
  const nextLink =
    nav.next !== null ? `<a class="nav next" href="${checkHref(runId, nav.next, mode)}">Next →</a>` : "";
  const header =
    `<header class="check-header">${back}<h1>${escapeHtml(check.id)}</h1>${statusBadge(check.status)}` +
    `${message}${warnings}${prevLink}${nextLink}</header>`;
  const modes = VIEW_MODES.map((m) => {
    const cls = m === mode ? "mode active" : "mode";
    const href = checkHref(runId, check.id, m);
    return `<a class="${cls}" href="${href}" data-mode="${m}">${MODE_LABELS[m]}</a>`;
  }).join("");
  const baseline = check.artifacts.baseline;
  const actual = check.artifacts.actual;
  const diff = check.artifacts.diff;
  let inner = "";
  if (baseline === undefined) {
    inner =
      actual !== undefined
        ? `<figure><img src="${artifactUrl(runId, actual)}" alt="Actual"><figcaption>${check.status === "error" ? "Actual" : "New baseline"}</figcaption></figure>`
        : "";
  } else if (mode === "side-by-side") {
    const baselineFig = `<figure><img src="${artifactUrl(runId, baseline)}" alt="Baseline"><figcaption>Baseline</figcaption></figure>`;
    const actualFig =
      actual !== undefined
        ? `<figure><img src="${artifactUrl(runId, actual)}" alt="Actual"><figcaption>Actual</figcaption></figure>`
        : "";
    const diffFig =
      diff !== undefined
        ? `<figure><img src="${artifactUrl(runId, diff)}" alt="Diff"><figcaption>Diff</figcaption></figure>`
        : "";
    inner = baselineFig + actualFig + diffFig;
  } else if (mode === "slider") {
    const top =
      actual !== undefined ? `<img class="slider-top" src="${artifactUrl(runId, actual)}" alt="Actual">` : "";
    inner =
      `<div class="slider" style="--split:50%"><img class="slider-base" src="${artifactUrl(runId, baseline)}" alt="Baseline">` +
      top +
      `<input type="range" min="0" max="100" value="50" aria-label="Slider position" data-slider></div>`;
  } else if (mode === "overlay") {
    const top =
      actual !== undefined
        ? `<img class="overlay-top" src="${artifactUrl(runId, actual)}" alt="Actual">`
        : "";
    inner =
      `<div class="overlay" style="--opacity:0.5"><img src="${artifactUrl(runId, baseline)}" alt="Baseline">` +
      top +
      `<input type="range" min="0" max="100" value="50" aria-label="Opacity" data-opacity></div>`;
  } else {
    inner =
      diff !== undefined
        ? `<figure><img src="${artifactUrl(runId, diff)}" alt="Diff"><figcaption>Diff</figcaption></figure>`
        : '<p class="empty">No diff image.</p>';
  }
  const compare = `<div class="compare compare-${mode}">${inner}</div>`;
  const review = renderReview(check);
  const verdicts = renderVerdicts(check);
  const button = (action: keyof typeof DECISION_LABELS) =>
    `<button type="submit" name="action" value="${action}">${DECISION_LABELS[action]}</button>`;
  const onlyRescued =
    check.status === "ai-rescued"
      ? button("approve") +
        button("reject") +
        '<p class="hint">New baseline: for a change that stays. Only this time: for a one-off difference; the ' +
        "decision is kept on this computer, so CI and other people are asked again.</p>"
      : "";
  const decidable =
    check.status === "failed" || check.status === "ai-rejected" || check.status === "ai-rescued";
  const form = decidable
    ? `<form class="decide" data-check="${escapeHtml(check.id)}">` +
      '<input name="reason" placeholder="Reason (optional)" aria-label="Reason">' +
      button("update") +
      onlyRescued +
      "</form>"
    : "";
  const editRegions =
    actual !== undefined
      ? `<a class="edit-regions" href="${regionsHref(runId, check.id)}">Edit regions</a>`
      : "";
  return `${header}<nav class="modes">${modes}${editRegions}</nav>${compare}${review}${verdicts}${form}`;
}
