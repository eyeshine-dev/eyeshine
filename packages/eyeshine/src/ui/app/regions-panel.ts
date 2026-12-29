// Side panel of the region editor: the list of rules and the form of the selected rule. Pure functions returning
// escaped HTML (runs in the browser).

import type { RegionRuleInput } from "../../core/schema/regions";
import { escapeHtml } from "../../report/escape";
import type { RegionType } from "../types";

/** Labels of the region types. */
export const TYPE_LABELS: Record<RegionType, string> = {
  ignore: "Ignore",
  tolerance: "Tolerance",
  displacement: "Displacement",
  ai: "AI rule",
};

/** Region types in the order of the type options of the rule form. */
const TYPE_ORDER: readonly RegionType[] = ["ignore", "tolerance", "displacement", "ai"];

/**
 * The list of rules: `<p class="empty">No regions yet. Pick a type and drag on the capture.</p>` when empty, else
 * `<ol class="region-list">` + for each rule i:
 * `<li class="region-item[ selected]"><button type="button" data-select="<i>"><i+1>. <label></button>`
 * `<span class="type type-<type>"><TYPE_LABELS[type]></span></li>` + `</ol>`,
 * where label = escaped `name`, or TYPE_LABELS[type] when the rule has no name, and " selected" is added when
 * i === selected.
 */
export function renderRegionList(rules: readonly RegionRuleInput[], selected: number | null): string {
  if (rules.length === 0) {
    return '<p class="empty">No regions yet. Pick a type and drag on the capture.</p>';
  }
  const items = rules
    .map((rule, i) => {
      const label = rule.name !== undefined ? escapeHtml(rule.name) : TYPE_LABELS[rule.type];
      const selectedClass = i === selected ? " selected" : "";
      return (
        `<li class="region-item${selectedClass}">` +
        `<button type="button" data-select="${String(i)}">${String(i + 1)}. ${label}</button>` +
        `<span class="type type-${rule.type}">${TYPE_LABELS[rule.type]}</span></li>`
      );
    })
    .join("");
  return `<ol class="region-list">${items}</ol>`;
}

/**
 * Form of one rule (all values escaped, numbers printed with String()):
 * `<form class="rule" data-index="<index>">`
 * + `<label>Name <input name="name" value="<name or empty>" maxlength="120"></label>`
 * + `<label>Type <select name="type">` + one `<option value="<t>"[ selected]><TYPE_LABELS[t]></option>` per type in
 *   the order ignore, tolerance, displacement, ai (" selected" on the rule's type) + `</select></label>`
 * + target: rect → `<p class="target">x <x>, y <y>, <width> × <height> px</p>` (× is U+00D7);
 *   selector → `<p class="target">Selector <code><selector></code></p>`
 * + displacement: `<label>Maximum shift (px) <input name="maxShift" type="number" min="1" max="500" step="1"`
 *   ` value="<maxShift>"></label>`
 * + tolerance and displacement: `<label>Allowed difference <input name="maxDiffRatio" type="number" min="0" max="1"`
 *   ` step="0.001" value="<maxDiffRatio or 0>"></label>`
 * + ai: `<label>Rule for the AI <textarea name="prompt" rows="4" maxlength="2000"`
 *   ` placeholder="What may change here, and what must stay the same">` + escaped prompt + `</textarea></label>`
 * + ai rules only: `extra` (raw HTML, inserted as is; default "")
 * + `<details class="more"[ open]><summary>More options</summary><label>Padding (px) <input name="padding" type="number"`
 *   ` min="0" max="200" step="1" value="<padding or 0>"></label></details>` (open when the rule has a padding: few
 *   regions need one, and next to the maximum shift it looked like both had to be set)
 * + each message: `<p class="issue">` + escaped message + `</p>`
 * + `<div class="rule-actions"><button type="button" data-move="-1"[ disabled]>Move up</button>`
 *   `<button type="button" data-move="1"[ disabled]>Move down</button>`
 *   `<button type="button" data-action="remove">Delete</button></div>` (Move up disabled for index 0, Move down for
 *   index count - 1)
 * + `</form>`.
 */
export function renderRuleForm(
  rule: RegionRuleInput,
  index: number,
  count: number,
  messages: readonly string[],
  extra = "",
): string {
  const r = rule as Record<string, unknown>;
  const rect = rule.rect;
  const target =
    rect !== undefined
      ? `<p class="target">x ${String(rect.x)}, y ${String(rect.y)}, ${String(rect.width)} × ${String(rect.height)} px</p>`
      : `<p class="target">Selector <code>${escapeHtml(rule.selector ?? "")}</code></p>`;
  const typeOptions = TYPE_ORDER.map(
    (t) => `<option value="${t}"${t === rule.type ? " selected" : ""}>${TYPE_LABELS[t]}</option>`,
  ).join("");
  const padding = rule.padding ?? 0;
  const more =
    `<details class="more"${padding === 0 ? "" : " open"}><summary>More options</summary>` +
    `<label>Padding (px) <input name="padding" type="number" min="0" max="200" step="1" value="${String(padding)}"></label></details>`;
  let fields = "";
  if (rule.type === "displacement") {
    fields += `<label>Maximum shift (px) <input name="maxShift" type="number" min="1" max="500" step="1" value="${String(r.maxShift ?? 0)}"></label>`;
  }
  if (rule.type === "tolerance" || rule.type === "displacement") {
    fields += `<label>Allowed difference <input name="maxDiffRatio" type="number" min="0" max="1" step="0.001" value="${String(r.maxDiffRatio ?? 0)}"></label>`;
  }
  if (rule.type === "ai") {
    const prompt = typeof r.prompt === "string" ? r.prompt : "";
    fields += `<label>Rule for the AI <textarea name="prompt" rows="4" maxlength="2000" placeholder="What may change here, and what must stay the same">${escapeHtml(prompt)}</textarea></label>${extra}`;
  }
  const issues = messages.map((message) => `<p class="issue">${escapeHtml(message)}</p>`).join("");
  const moveUp = index === 0 ? " disabled" : "";
  const moveDown = index === count - 1 ? " disabled" : "";
  const actions =
    `<div class="rule-actions">` +
    `<button type="button" data-move="-1"${moveUp}>Move up</button>` +
    `<button type="button" data-move="1"${moveDown}>Move down</button>` +
    `<button type="button" data-action="remove">Delete</button></div>`;
  return (
    `<form class="rule" data-index="${String(index)}">` +
    `<label>Name <input name="name" value="${escapeHtml(rule.name ?? "")}" maxlength="120"></label>` +
    `<label>Type <select name="type">${typeOptions}</select></label>` +
    target +
    fields +
    more +
    issues +
    actions +
    `</form>`
  );
}

/**
 * The panel: `<aside class="regions-panel"><h2>Regions (<count>)</h2>` + renderRegionList + (the selected rule exists
 * ? renderRuleForm(rule, selected, count, issues[selected] ?? [], extra) : `<p class="hint">Select a region to edit it.</p>`)
 * + `<p class="note">Regions are applied in this order on the next run. Rules written in the test code are not listed
 * here.</p></aside>`.
 */
export function renderRegionsPanel(
  rules: readonly RegionRuleInput[],
  selected: number | null,
  issues: Readonly<Record<number, readonly string[]>>,
  extra = "",
): string {
  const list = renderRegionList(rules, selected);
  const selectedRule = selected !== null ? rules[selected] : undefined;
  const form =
    selected !== null && selectedRule !== undefined
      ? renderRuleForm(selectedRule, selected, rules.length, issues[selected] ?? [], extra)
      : '<p class="hint">Select a region to edit it.</p>';
  const note =
    '<p class="note">Regions are applied in this order on the next run. Rules written in the test code are not listed here.</p>';
  return `<aside class="regions-panel"><h2>Regions (${String(rules.length)})</h2>${list}${form}${note}</aside>`;
}
