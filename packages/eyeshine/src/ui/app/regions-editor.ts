// DOM controller of the region editor: pointer drawing, moving and resizing, the side panel, saving. Views and state
// are pure (regions-view.ts, regions-panel.ts, regions-state.ts, regions-geometry.ts); this file only wires events.

import type { CheckResult } from "../../core/schema/manifest";
import type { CssRect, RegionRuleInput } from "../../core/schema/regions";
import type {
  RegionsEditorState,
  RegionsRequest,
  RegionsResponse,
  RegionType,
  TryRuleRequest,
  TryRuleResult,
  TryState,
} from "../types";
import { REGION_TYPES } from "../types";
import {
  coverageOf,
  type Handle,
  imageToCss,
  moveRect,
  percentStyle,
  pointerToCss,
  reachOf,
  rectFromDrag,
  resizeRect,
  type Size,
} from "./regions-geometry";
import { renderRegionsPanel } from "./regions-panel";
import {
  canonical,
  createEditor,
  type EditorAction,
  isDirty,
  newRule,
  reduce,
  validateRule,
  validateRules,
} from "./regions-state";
import { renderTryBox } from "./regions-try";
import { renderRegionsView } from "./regions-view";

export interface EditorHost {
  app: HTMLElement;
  toast(message: string, error?: boolean): void;
  api<T>(path: string, init?: RequestInit): Promise<T>;
}

interface Session {
  runId: string;
  check: CheckResult;
  file: string;
  state: RegionsEditorState;
  /** Try box of the selected AI rule; `key` = canonical JSON of the rule it was run for. */
  trial: { key: string; state: TryState };
}

type Gesture =
  | { kind: "draw"; start: { x: number; y: number }; box: HTMLElement }
  | { kind: "move"; index: number; start: { x: number; y: number }; rect: CssRect; moved: boolean }
  | { kind: "resize"; index: number; handle: Handle; start: { x: number; y: number }; rect: CssRect };

let host: EditorHost | null = null;
let session: Session | null = null;
let gesture: Gesture | null = null;

const regionsUrl = (runId: string, checkId: string) =>
  `/api/runs/${encodeURIComponent(runId)}/checks/${encodeURIComponent(checkId)}/regions`;

function dprOf(check: CheckResult): number {
  return check.image?.dpr ?? 1;
}

function boundsOf(check: CheckResult): Size {
  const dpr = dprOf(check);
  return {
    width: Math.round((check.image?.width ?? 0) / dpr),
    height: Math.round((check.image?.height ?? 0) / dpr),
  };
}

/** True when the editor holds unsaved changes. */
export function hasUnsavedRegions(): boolean {
  return session !== null && isDirty(session.state);
}

/** The editor session is for this check. */
export function editing(runId: string, checkId: string): boolean {
  return session !== null && session.runId === runId && session.check.id === checkId;
}

/** Forgets the session (after leaving the editor). */
export function closeRegionsEditor(): void {
  session = null;
  gesture = null;
}

/** The selected rule when it is an AI region drawn on the capture. */
function selectedAiRule(s: Session): RegionRuleInput | null {
  const rule = s.state.selected !== null ? s.state.rules[s.state.selected] : undefined;
  return rule?.type === "ai" && rule.rect !== undefined ? rule : null;
}

/** Try state of the selected rule (idle again once the rule changed). */
function trialState(s: Session): TryState {
  const rule = selectedAiRule(s);
  if (!rule) return { status: "idle" };
  return s.trial.key === canonical(rule) || s.trial.state.status === "running"
    ? s.trial.state
    : { status: "idle" };
}

function tryBoxHtml(s: Session): string {
  const rule = selectedAiRule(s);
  if (!rule) return "";
  return renderTryBox(trialState(s), validateRule(rule).length === 0);
}

/** The areas that the edited rules can handle (reachOf). */
function reaches(s: Session): CssRect[] {
  const bounds = boundsOf(s.check);
  return s.state.rules.flatMap((rule) => reachOf(rule, bounds) ?? []);
}

function viewHtml(s: Session): string {
  const issues = validateRules(s.state.rules);
  const rects = reaches(s);
  const coverage = coverageOf(
    s.check.clusters.map((c) => c.rect),
    rects,
    dprOf(s.check),
  );
  return renderRegionsView(
    {
      runId: s.runId,
      check: s.check,
      state: s.state,
      coverage,
      file: s.file,
      dirty: isDirty(s.state),
      issues: Object.keys(issues).length,
    },
    renderRegionsPanel(s.state.rules, s.state.selected, issues, tryBoxHtml(s)),
  );
}

/** Repaints the whole editor. */
function paint(): void {
  if (!host || !session) return;
  host.app.innerHTML = viewHtml(session);
}

/**
 * Repaints everything but the rule form, whose validation messages are refreshed in place: keeps the focus and caret
 * while typing, and never replaces the DOM under a pending click (a field's change event fires between mousedown and
 * click on the next button).
 */
function paintAroundForm(): void {
  if (!host || !session) return;
  const form = host.app.querySelector("form.rule");
  if (!form) {
    paint();
    return;
  }
  const template = document.createElement("template");
  template.innerHTML = viewHtml(session);
  for (const selector of [".toolbar", ".coverage", ".editor-canvas", ".region-list", ".regions-panel h2"]) {
    const fresh = template.content.querySelector(selector);
    const old = host.app.querySelector(selector);
    if (fresh && old) old.replaceWith(fresh);
  }
  const tryBox = form.querySelector(".try");
  const freshTry = template.content.querySelector("form.rule .try");
  if (tryBox && freshTry) tryBox.replaceWith(freshTry);
  for (const issue of form.querySelectorAll(".issue")) issue.remove();
  const actions = form.querySelector(".rule-actions");
  for (const issue of template.content.querySelectorAll("form.rule .issue"))
    form.insertBefore(issue, actions);
}

function dispatch(action: EditorAction, full = true): void {
  if (!session) return;
  const next = reduce(session.state, action);
  if (next === session.state) return;
  session.state = next;
  if (full) paint();
  else paintAroundForm();
}

/** Opens (or repaints) the editor for a check. */
export async function openRegionsEditor(
  target: EditorHost,
  runId: string,
  check: CheckResult,
): Promise<void> {
  host = target;
  if (!editing(runId, check.id)) {
    const loaded = await target.api<RegionsResponse>(regionsUrl(runId, check.id));
    session = {
      runId,
      check,
      file: loaded.path,
      state: createEditor(check.id, loaded.regions),
      trial: { key: "", state: { status: "idle" } },
    };
  } else if (session) {
    session.check = check;
  }
  paint();
}

async function save(): Promise<void> {
  if (!host || !session) return;
  const s = session;
  const body: RegionsRequest = { regions: s.state.rules };
  try {
    const saved = await host.api<RegionsResponse>(regionsUrl(s.runId, s.check.id), {
      method: "PUT",
      headers: { "content-type": "application/json", "x-eyeshine": "1" },
      body: JSON.stringify(body),
    });
    dispatch({ type: "saved", rules: saved.regions });
    host.toast(
      saved.exists
        ? `Saved ${saved.path}. Run the tests again to apply the regions.`
        : `Removed ${saved.path} (no regions left).`,
    );
  } catch (error) {
    host.toast(error instanceof Error ? error.message : String(error), true);
  }
}

/** Asks the AI about the selected AI rule (one request at a time; the server refuses concurrent tries). */
async function tryRule(): Promise<void> {
  if (!host || !session) return;
  const s = session;
  const rule = selectedAiRule(s);
  if (rule?.type !== "ai" || rule.rect === undefined || s.trial.state.status === "running") return;
  const key = canonical(rule);
  s.trial = { key, state: { status: "running" } };
  paintAroundForm();
  const body: TryRuleRequest = {
    rule: {
      rect: rule.rect,
      prompt: rule.prompt,
      ...(rule.name !== undefined ? { name: rule.name } : {}),
      ...(rule.padding !== undefined ? { padding: rule.padding } : {}),
    },
  };
  let state: TryState;
  try {
    const result = await host.api<TryRuleResult>(`${regionsUrl(s.runId, s.check.id)}/try`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-eyeshine": "1" },
      body: JSON.stringify(body),
    });
    state = { status: "done", result };
  } catch (error) {
    state = { status: "failed", message: error instanceof Error ? error.message : String(error) };
  }
  if (session !== s) return;
  s.trial = { key, state };
  paintAroundForm();
}

function suggest(): void {
  if (!session) return;
  const dpr = dprOf(session.check);
  const rects = reaches(session);
  const clusters = session.check.clusters.map((c) => c.rect);
  const coverage = coverageOf(clusters, rects, dpr);
  const open = clusters.filter((_, i) => coverage[i] !== "covered");
  if (open.length === 0) {
    host?.toast("Every changed area is already covered by a region.");
    return;
  }
  const first = session.state.rules.length;
  dispatch({
    type: "append",
    rules: open.map((rect, i) => newRule("ai", imageToCss(rect, dpr), `area-${first + i + 1}`)),
  });
  host?.toast(`Added ${open.length} AI region(s): write what may change in each one, then save.`);
}

function revert(): void {
  if (!session) return;
  const tool = session.state.tool;
  session.state = {
    ...createEditor(session.check.id, JSON.parse(session.state.saved) as RegionRuleInput[]),
    tool,
  };
  paint();
}

function pointOf(event: PointerEvent): { x: number; y: number } | null {
  if (!host || !session) return null;
  const img = host.app.querySelector<HTMLImageElement>(".editor-canvas img");
  if (!img) return null;
  return pointerToCss(event.clientX, event.clientY, img.getBoundingClientRect(), boundsOf(session.check));
}

function ruleRect(index: number): CssRect | undefined {
  return session?.state.rules[index]?.rect;
}

function onPointerDown(event: PointerEvent): void {
  if (!host || !session || event.button !== 0) return;
  const canvas = (event.target as HTMLElement).closest<HTMLElement>(".editor-canvas");
  if (!canvas) return;
  const start = pointOf(event);
  if (!start) return;
  const target = event.target as HTMLElement;
  const handle = target.closest<HTMLElement>("[data-handle]");
  const region = target.closest<HTMLElement>(".region");
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  if (handle && region) {
    const index = Number(region.dataset.index);
    const rect = ruleRect(index);
    if (rect) gesture = { kind: "resize", index, handle: handle.dataset.handle as Handle, start, rect };
    return;
  }
  if (region) {
    const index = Number(region.dataset.index);
    const rect = ruleRect(index);
    if (session.state.selected !== index) dispatch({ type: "select", index });
    if (rect) gesture = { kind: "move", index, start, rect, moved: false };
    return;
  }
  const box = document.createElement("div");
  box.className = "drawing";
  canvas.append(box);
  gesture = { kind: "draw", start, box };
}

function onPointerMove(event: PointerEvent): void {
  if (!gesture || !session || !host) return;
  const point = pointOf(event);
  if (!point) return;
  const bounds = boundsOf(session.check);
  const dx = point.x - gesture.start.x;
  const dy = point.y - gesture.start.y;
  if (gesture.kind === "draw") {
    const rect = rectFromDrag(gesture.start, point, bounds);
    gesture.box.setAttribute("style", rect ? percentStyle(rect, bounds) : "display:none");
    return;
  }
  const rect =
    gesture.kind === "move"
      ? moveRect(gesture.rect, dx, dy, bounds)
      : resizeRect(gesture.rect, gesture.handle, dx, dy, bounds);
  if (gesture.kind === "move" && (Math.abs(dx) >= 1 || Math.abs(dy) >= 1)) gesture.moved = true;
  host.app
    .querySelector(`.region[data-index="${gesture.index}"]`)
    ?.setAttribute("style", percentStyle(rect, bounds));
}

function onPointerUp(event: PointerEvent): void {
  if (!gesture || !session) return;
  const current = gesture;
  gesture = null;
  const point = pointOf(event) ?? current.start;
  const bounds = boundsOf(session.check);
  const dx = point.x - current.start.x;
  const dy = point.y - current.start.y;
  if (current.kind === "draw") {
    current.box.remove();
    const rect = rectFromDrag(current.start, point, bounds);
    if (rect) dispatch({ type: "add", rule: newRule(session.state.tool, rect) });
    else if (session.state.selected !== null) dispatch({ type: "select", index: null });
    return;
  }
  if (current.kind === "move" && !current.moved) return;
  const rect =
    current.kind === "move"
      ? moveRect(current.rect, dx, dy, bounds)
      : resizeRect(current.rect, current.handle, dx, dy, bounds);
  dispatch({ type: "update", index: current.index, patch: { rect } });
}

/** Value of a form field as a rule patch (empty optional fields are removed). */
function patchOf(field: HTMLInputElement | HTMLTextAreaElement): Record<string, unknown> | null {
  switch (field.name) {
    case "name":
      return { name: field.value.trim() === "" ? undefined : field.value };
    case "prompt":
      return { prompt: field.value };
    case "padding":
      return { padding: field.value === "" ? undefined : Number(field.value) };
    case "maxDiffRatio":
    case "maxShift":
      return { [field.name]: field.value === "" ? Number.NaN : Number(field.value) };
    default:
      return null;
  }
}

function formIndex(element: Element): number | null {
  const form = element.closest<HTMLElement>("form.rule");
  return form ? Number(form.dataset.index) : null;
}

/** Wires the editor's events once (delegated on the app element). */
export function installRegionsEditor(target: EditorHost, active: () => boolean): void {
  host = target;
  const app = target.app;
  app.addEventListener("pointerdown", (event) => {
    if (active()) onPointerDown(event);
  });
  app.addEventListener("pointermove", (event) => {
    if (active()) onPointerMove(event);
  });
  app.addEventListener("pointerup", (event) => {
    if (active()) onPointerUp(event);
  });
  app.addEventListener("pointercancel", () => {
    if (gesture?.kind === "draw") gesture.box.remove();
    gesture = null;
    if (active()) paint();
  });

  app.addEventListener("click", (event) => {
    if (!active() || !session) return;
    const el = (event.target as HTMLElement).closest<HTMLElement>("button");
    if (!el) return;
    if (el.dataset.tool && (REGION_TYPES as readonly string[]).includes(el.dataset.tool)) {
      dispatch({ type: "tool", tool: el.dataset.tool as RegionType });
    } else if (el.dataset.action === "suggest") suggest();
    else if (el.dataset.action === "revert") revert();
    else if (el.dataset.action === "save") void save();
    else if (el.dataset.action === "try") void tryRule();
    else if (el.dataset.select !== undefined) dispatch({ type: "select", index: Number(el.dataset.select) });
    else if (el.dataset.move !== undefined) {
      const index = formIndex(el);
      if (index !== null) dispatch({ type: "move", index, delta: Number(el.dataset.move) as -1 | 1 });
    } else if (el.dataset.action === "remove") {
      const index = formIndex(el);
      if (index !== null) dispatch({ type: "remove", index });
    }
  });

  app.addEventListener("input", (event) => {
    if (!active()) return;
    const field = event.target as HTMLInputElement | HTMLTextAreaElement;
    const index = formIndex(field);
    const patch = patchOf(field);
    if (index !== null && patch) dispatch({ type: "update", index, patch }, false);
  });

  app.addEventListener("change", (event) => {
    if (!active()) return;
    const field = event.target as HTMLElement;
    const index = formIndex(field);
    if (index === null) return;
    if (field instanceof HTMLSelectElement && field.name === "type") {
      dispatch({ type: "retype", index, to: field.value as RegionType });
    }
  });

  document.addEventListener("keydown", (event) => {
    if (!active() || !session || event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as HTMLElement).closest("input, textarea, select")) return;
    const selected = session.state.selected;
    if ((event.key === "Delete" || event.key === "Backspace") && selected !== null) {
      event.preventDefault();
      dispatch({ type: "remove", index: selected });
      return;
    }
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const arrow = arrows[event.key];
    const rect = selected !== null ? ruleRect(selected) : undefined;
    if (arrow && selected !== null && rect) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const moved = moveRect(rect, arrow[0] * step, arrow[1] * step, boundsOf(session.check));
      dispatch({ type: "update", index: selected, patch: { rect: moved } });
    }
  });

  window.addEventListener("beforeunload", (event) => {
    if (hasUnsavedRegions()) event.preventDefault();
  });
}
