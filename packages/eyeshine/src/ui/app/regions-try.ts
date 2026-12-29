// "Try this rule" box of the region editor: asks the AI about the selected AI region before saving it. Pure function
// returning escaped HTML (runs in the browser).
import { escapeHtml } from "../../report/escape";
import type { TryOutcome, TryState } from "../types";

/** Labels of the try outcomes. */
export const TRY_LABELS: Record<TryOutcome, string> = {
  "no-change": "No change",
  accepted: "Accepted",
  rejected: "Rejected",
  unsure: "Unsure",
  error: "Error",
};

/**
 * `<div class="try">`
 * + `<button type="button" data-action="try"[ disabled]>Try this rule</button>` (disabled when `canTry` is false or the
 *   state is "running")
 * + by state:
 *   - idle: `<p class="try-hint">Asks the AI about this region of the run, the way the next run will.</p>`
 *   - running: `<p class="try-running" role="status">Asking the AI…</p>` (… is U+2026)
 *   - failed: `<p class="try-result try-error" role="status">` + escaped message + `</p>`
 *   - done: `<p class="try-result try-<outcome>" role="status"><strong><TRY_LABELS[outcome]></strong> ` + escaped
 *     result.message + `</p>`; then, when result.verdict exists, `<p class="try-meta"><provider> · <model> · <timing></p>`
 *     (escaped provider and model; · is U+00B7 with one space on each side; timing = "from the cache" when
 *     verdict.cached, else `<latencyMs> ms` with latencyMs ?? 0); then, when result.prompt exists,
 *     `<details class="try-prompt"><summary>Request sent</summary><pre>` + escaped prompt + `</pre></details>`
 * + `</div>`.
 */
export function renderTryBox(state: TryState, canTry: boolean): string {
  const disabled = !canTry || state.status === "running" ? " disabled" : "";
  const button = `<button type="button" data-action="try"${disabled}>Try this rule</button>`;
  let body = "";
  if (state.status === "idle") {
    body = '<p class="try-hint">Asks the AI about this region of the run, the way the next run will.</p>';
  } else if (state.status === "running") {
    body = '<p class="try-running" role="status">Asking the AI…</p>';
  } else if (state.status === "failed") {
    body = `<p class="try-result try-error" role="status">${escapeHtml(state.message)}</p>`;
  } else {
    const result = state.result;
    body =
      `<p class="try-result try-${result.outcome}" role="status">` +
      `<strong>${TRY_LABELS[result.outcome]}</strong> ${escapeHtml(result.message)}</p>`;
    const verdict = result.verdict;
    if (verdict !== undefined) {
      const timing = verdict.cached ? "from the cache" : `${String(verdict.latencyMs ?? 0)} ms`;
      body +=
        `<p class="try-meta">${escapeHtml(verdict.provider)} · ${escapeHtml(verdict.model)}` +
        ` · ${timing}</p>`;
    }
    if (result.prompt !== undefined) {
      body +=
        `<details class="try-prompt"><summary>Request sent</summary><pre>${escapeHtml(result.prompt)}` +
        "</pre></details>";
    }
  }
  return `<div class="try">${button}${body}</div>`;
}
