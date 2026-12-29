// Region editor page: header, toolbar, coverage line and the canvas (capture + regions). Pure functions returning
// escaped HTML (runs in the browser); the side panel is rendered by regions-panel.ts and passed in.
import type { CheckResult } from "../../core/schema/manifest";
import { escapeHtml } from "../../report/escape";
import type { CoverageStatus, RegionsEditorState } from "../types";
import { REGION_TYPES } from "../types";
import { HANDLES, imageToCss, percentStyle, reachOf } from "./regions-geometry";
import { TYPE_LABELS } from "./regions-panel";
import { artifactUrl, checkHref } from "./render";

export interface RegionsViewInput {
  runId: string;
  check: CheckResult;
  state: RegionsEditorState;
  /** Coverage of `check.clusters` by the edited rules (coverageOf), one per cluster. */
  coverage: readonly CoverageStatus[];
  /** Repo-relative path of the regions file. */
  file: string;
  /** Unsaved changes (isDirty). */
  dirty: boolean;
  /** Number of rules with validation problems. */
  issues: number;
}

/**
 * `<div class="toolbar" role="toolbar" aria-label="Region tools">`
 * + for each type in REGION_TYPES: `<button type="button" data-tool="<type>" aria-pressed="<true|false>">`
 *   + TYPE_LABELS[type] + `</button>` (true for state.tool)
 * + `<button type="button" data-action="suggest"[ disabled]>Suggest from changes</button>` (disabled when the check
 *   has no clusters)
 * + `<span class="spacer"></span>`
 * + `<button type="button" data-action="revert"[ disabled]>Revert</button>` (disabled when not dirty)
 * + `<button type="button" data-action="save"[ disabled]>Save</button>` (disabled when not dirty or issues > 0)
 * + `</div>`.
 */
export function renderToolbar(input: RegionsViewInput): string {
  const tool = input.state.tool;
  const toolButtons = REGION_TYPES.map(
    (type) =>
      `<button type="button" data-tool="${type}" aria-pressed="${type === tool ? "true" : "false"}">${TYPE_LABELS[type]}</button>`,
  ).join("");
  const suggestDisabled = input.check.clusters.length === 0 ? " disabled" : "";
  const revertDisabled = input.dirty ? "" : " disabled";
  const saveDisabled = !input.dirty || input.issues > 0 ? " disabled" : "";
  return (
    '<div class="toolbar" role="toolbar" aria-label="Region tools">' +
    toolButtons +
    `<button type="button" data-action="suggest"${suggestDisabled}>Suggest from changes</button>` +
    '<span class="spacer"></span>' +
    `<button type="button" data-action="revert"${revertDisabled}>Revert</button>` +
    `<button type="button" data-action="save"${saveDisabled}>Save</button>` +
    "</div>"
  );
}

/**
 * The drawing surface. `<p class="empty">No capture to draw on.</p>` when the check has no `image` or no
 * `artifacts.actual`. Otherwise, with dpr = image.dpr and bounds = { width: Math.round(image.width / dpr),
 * height: Math.round(image.height / dpr) } (CSS pixels):
 * `<div class="editor-canvas" data-width="<bounds.width>" data-height="<bounds.height>" data-tool="<state.tool>">`
 * + `<img src="<artifactUrl(runId, actual)>" alt="Actual" draggable="false">`
 * + for each region result of the run (`check.regions`) whose `rect` is not null:
 *   `<div class="run-region" style="<percentStyle(imageToCss(rect, dpr), bounds)>" title="<label> (this run)"></div>`
 *   where label = escaped name, or the type when there is no name
 * + for each cluster i: `<div class="cluster cluster-<coverage[i] or uncovered>" style="<percentStyle(imageToCss(
 *   cluster.rect, dpr), bounds)>"></div>`
 * + for each edited rule i that has a `rect` (selector rules are not drawn), when i is the selected rule and its reach
 *   (reachOf) is bigger than its rect, `<div class="reach region-<type>" style="<percentStyle(reach, bounds)>"></div>`;
 *   then
 *   `<div class="region region-<type>[ selected]" data-index="<i>" style="<percentStyle(rule.rect, bounds)>">`
 *   + `<span class="region-label"><i+1>. <label></span>` (label = escaped name, or TYPE_LABELS[type])
 *   + when i is the selected rule, one `<span class="handle handle-<h>" data-handle="<h>"></span>` per h in HANDLES
 *   + `</div>`
 * + `</div>`.
 */
export function renderCanvas(input: RegionsViewInput): string {
  const image = input.check.image;
  const actual = input.check.artifacts.actual;
  if (image === undefined || actual === undefined) {
    return '<p class="empty">No capture to draw on.</p>';
  }
  const dpr = image.dpr;
  const bounds = { width: Math.round(image.width / dpr), height: Math.round(image.height / dpr) };
  const runRegions = input.check.regions
    .map((region) => {
      const rect = region.rect;
      if (rect === null) {
        return "";
      }
      const label = region.name ?? region.type;
      return (
        `<div class="run-region" style="${percentStyle(imageToCss(rect, dpr), bounds)}"` +
        ` title="${escapeHtml(label)} (this run)"></div>`
      );
    })
    .join("");
  const clusters = input.check.clusters
    .map((cluster, i) => {
      const status = input.coverage[i] ?? "uncovered";
      const style = percentStyle(imageToCss(cluster.rect, dpr), bounds);
      return `<div class="cluster cluster-${status}" style="${style}"></div>`;
    })
    .join("");
  const rules = input.state.rules
    .map((rule, i) => {
      const rect = rule.rect;
      if (rect === undefined) {
        return "";
      }
      const label = rule.name !== undefined ? escapeHtml(rule.name) : TYPE_LABELS[rule.type];
      const selected = i === input.state.selected;
      const handles = selected
        ? HANDLES.map(
            (handle) => `<span class="handle handle-${handle}" data-handle="${handle}"></span>`,
          ).join("")
        : "";
      const reach = selected ? reachOf(rule, bounds) : null;
      const grown = reach !== null && (reach.width > rect.width || reach.height > rect.height);
      return (
        (grown
          ? `<div class="reach region-${rule.type}" style="${percentStyle(reach, bounds)}"></div>`
          : "") +
        `<div class="region region-${rule.type}${selected ? " selected" : ""}" data-index="${String(i)}"` +
        ` style="${percentStyle(rect, bounds)}">` +
        `<span class="region-label">${String(i + 1)}. ${label}</span>` +
        handles +
        "</div>"
      );
    })
    .join("");
  return (
    `<div class="editor-canvas" data-width="${String(bounds.width)}" data-height="${String(bounds.height)}" data-tool="${input.state.tool}">` +
    `<img src="${artifactUrl(input.runId, actual)}" alt="Actual" draggable="false">` +
    runRegions +
    clusters +
    rules +
    "</div>"
  );
}

/**
 * The page:
 * `<header class="check-header"><a class="back" href="<checkHref(runId, check.id, "side-by-side")>">← <escaped check
 * id></a><h1>Regions</h1><code class="file"><escaped file></code></header>` (← is U+2190 followed by one space)
 * + renderToolbar(input)
 * + coverage: no clusters → `<p class="coverage">No changed areas in this run.</p>`; else
 *   `<p class="coverage"><n> changed area(s): <c> covered, <p> partly covered, <u> not covered. Regions apply on the
 *   next run.</p>` (counts of "covered", "partial" and "uncovered" in `coverage`; n = number of clusters)
 * + `<div class="regions-layout">` + renderCanvas(input) + panelHtml + `</div>`.
 */
export function renderRegionsView(input: RegionsViewInput, panelHtml: string): string {
  const { check } = input;
  const header =
    '<header class="check-header">' +
    `<a class="back" href="${checkHref(input.runId, check.id, "side-by-side")}">← ${escapeHtml(check.id)}</a>` +
    "<h1>Regions</h1>" +
    `<code class="file">${escapeHtml(input.file)}</code>` +
    "</header>";
  const covered = input.coverage.filter((status) => status === "covered").length;
  const partial = input.coverage.filter((status) => status === "partial").length;
  const uncovered = input.coverage.filter((status) => status === "uncovered").length;
  const coverage =
    check.clusters.length === 0
      ? '<p class="coverage">No changed areas in this run.</p>'
      : `<p class="coverage">${String(check.clusters.length)} changed area(s): ${String(covered)} covered, ` +
        `${String(partial)} partly covered, ${String(uncovered)} not covered. Regions apply on the next run.</p>`;
  return (
    header +
    renderToolbar(input) +
    coverage +
    `<div class="regions-layout">${renderCanvas(input)}${panelHtml}</div>`
  );
}
