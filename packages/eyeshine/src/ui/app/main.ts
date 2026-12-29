// Browser entry of the review UI: routing, data loading and event wiring. Views are pure functions (render.ts) over
// pure state helpers (state.ts); this file only talks to the DOM and the local server.
import type { CheckResult, RunManifest } from "../../core/schema/manifest";
import type { DecisionRequest, DecisionResponse, Route, RunListItem, StatusFilter, ViewMode } from "../types";
import { VIEW_MODES } from "../types";
import {
  closeRegionsEditor,
  editing,
  hasUnsavedRegions,
  installRegionsEditor,
  openRegionsEditor,
} from "./regions-editor";
import { renderCheckView, renderRunList, renderRunView } from "./render";
import { filterCounts, formatRoute, isPending, neighbour, parseRoute, visibleChecks } from "./state";

const app = document.getElementById("app") as HTMLElement;
const toastBox = document.getElementById("toast") as HTMLElement;
const reviewerButton = document.querySelector<HTMLButtonElement>("[data-action=reviewer]");

const manifests = new Map<string, RunManifest>();
let listState: { runId: string; filter: StatusFilter; query: string } | null = null;
let reviewer = localStorage.getItem("eyeshine.reviewer") ?? "";
let toastTimer: number | undefined;

function toast(message: string, error = false): void {
  toastBox.textContent = message;
  toastBox.className = error ? "error" : "";
  toastBox.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastBox.hidden = true;
  }, 4000);
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
  return body;
}

async function manifestOf(runId: string, fresh = false): Promise<RunManifest> {
  const cached = manifests.get(runId);
  if (cached && !fresh) return cached;
  const manifest = await api<RunManifest>(`/api/runs/${encodeURIComponent(runId)}`);
  manifests.set(runId, manifest);
  return manifest;
}

function showReviewer(): void {
  if (reviewerButton) reviewerButton.textContent = reviewer ? `Reviewer: ${reviewer}` : "Set reviewer";
}

function askReviewer(): string {
  const name = window.prompt("Your name (recorded with every decision)", reviewer)?.trim() ?? "";
  if (name) {
    reviewer = name;
    localStorage.setItem("eyeshine.reviewer", name);
    showReviewer();
  }
  return reviewer;
}

/** Check ids in the order of the last list the user saw (for previous / next). */
function navigationIds(manifest: RunManifest): string[] {
  const state =
    listState?.runId === manifest.run.id ? listState : { filter: "attention" as StatusFilter, query: "" };
  return visibleChecks(manifest.checks, state.filter, state.query).map((c) => c.id);
}

async function render(): Promise<void> {
  const route = parseRoute(location.hash);
  if (route.view !== "regions") closeRegionsEditor();
  try {
    if (route.view === "runs") {
      app.innerHTML = renderRunList(await api<RunListItem[]>("/api/runs"));
      document.title = "eyeshine review";
      return;
    }
    const manifest = await manifestOf(route.runId);
    if (route.view === "run") {
      listState = { runId: route.runId, filter: route.filter, query: route.query };
      const visible = visibleChecks(manifest.checks, route.filter, route.query);
      app.innerHTML = renderRunView(
        manifest,
        route.filter,
        route.query,
        visible,
        filterCounts(manifest.checks),
      );
      document.title = `${manifest.run.id} · eyeshine`;
      return;
    }
    const check = manifest.checks.find((c) => c.id === route.checkId);
    if (!check) {
      app.innerHTML = '<p class="empty">This check is not part of the run.</p>';
      return;
    }
    if (route.view === "regions") {
      await openRegionsEditor({ app, toast, api }, route.runId, check);
      document.title = `Regions · ${check.id} · eyeshine`;
      return;
    }
    let ids = navigationIds(manifest);
    if (!ids.includes(check.id)) ids = visibleChecks(manifest.checks, "all", "").map((c) => c.id);
    app.innerHTML = renderCheckView(manifest, check, route.mode, {
      prev: neighbour(ids, check.id, -1),
      next: neighbour(ids, check.id, 1),
    });
    app.insertAdjacentHTML(
      "beforeend",
      '<p class="hint"><kbd>j</kbd>/<kbd>k</kbd> next/previous · <kbd>1</kbd>–<kbd>4</kbd> views · <kbd>u</kbd> new baseline · <kbd>a</kbd> only this time · <kbd>r</kbd> reject</p>',
    );
    document.title = `${check.id} · eyeshine`;
  } catch (error) {
    app.innerHTML = "";
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = error instanceof Error ? error.message : String(error);
    app.append(p);
  }
}

function go(route: Route, replace = false): void {
  const hash = formatRoute(route);
  if (replace) {
    history.replaceState(null, "", hash);
    void render();
  } else {
    location.hash = hash;
  }
}

async function decide(
  runId: string,
  action: DecisionRequest["action"],
  checkIds: string[],
  reason: string,
): Promise<boolean> {
  const by = reviewer || askReviewer();
  if (!by) {
    toast("A reviewer name is required", true);
    return false;
  }
  const body: DecisionRequest = { action, checkIds, by, ...(reason.trim() ? { reason: reason.trim() } : {}) };
  try {
    const result = await api<DecisionResponse>(`/api/runs/${encodeURIComponent(runId)}/decisions`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-eyeshine": "1" },
      body: JSON.stringify(body),
    });
    manifests.set(runId, result.manifest);
    toast(result.lines.join("\n"));
    return true;
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), true);
    return false;
  }
}

async function decideCurrent(action: DecisionRequest["action"]): Promise<void> {
  const route = parseRoute(location.hash);
  if (route.view !== "check") return;
  const manifest = await manifestOf(route.runId);
  const ids = navigationIds(manifest);
  const reason = app.querySelector<HTMLInputElement>("form.decide input[name=reason]")?.value ?? "";
  if (!(await decide(route.runId, action, [route.checkId], reason))) return;
  const next = neighbour(ids, route.checkId, 1);
  if (next) go({ view: "check", runId: route.runId, checkId: next, mode: route.mode });
  else
    go({
      view: "run",
      runId: route.runId,
      filter: listState?.filter ?? "attention",
      query: listState?.query ?? "",
    });
}

function allowed(check: CheckResult | undefined, action: DecisionRequest["action"]): boolean {
  if (!check) return false;
  if (action === "update") return ["failed", "ai-rejected", "ai-rescued"].includes(check.status);
  return check.status === "ai-rescued";
}

app.addEventListener("submit", (event) => {
  const form = (event.target as HTMLElement).closest("form.decide");
  if (!form) return;
  event.preventDefault();
  const submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null;
  const action = submitter?.value as DecisionRequest["action"] | undefined;
  if (action) void decideCurrent(action);
});

app.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
    "button[data-action=approve-pending]",
  );
  if (!button) return;
  const route = parseRoute(location.hash);
  if (route.view !== "run") return;
  void (async () => {
    const manifest = await manifestOf(route.runId);
    const pending = manifest.checks.filter(isPending).map((c) => c.id);
    if (
      pending.length === 0 ||
      !window.confirm(
        `Approve ${pending.length} AI-rescued check(s) only this time? Their baselines do not change.`,
      )
    )
      return;
    if (await decide(route.runId, "approve", pending, "")) void render();
  })();
});

let searchTimer: number | undefined;
app.addEventListener("input", (event) => {
  const target = event.target as HTMLInputElement;
  if (target.matches("[data-slider]")) {
    target.closest<HTMLElement>(".slider")?.style.setProperty("--split", `${target.value}%`);
  } else if (target.matches("[data-opacity]")) {
    target
      .closest<HTMLElement>(".overlay")
      ?.style.setProperty("--opacity", String(Number(target.value) / 100));
  } else if (target.matches("input[name=q]")) {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      const route = parseRoute(location.hash);
      if (route.view !== "run") return;
      const caret = target.selectionStart;
      go({ ...route, query: target.value }, true);
      const input = app.querySelector<HTMLInputElement>("input[name=q]");
      input?.focus();
      if (input && caret !== null) input.setSelectionRange(caret, caret);
    }, 200);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const typing = (event.target as HTMLElement).closest("input, textarea, select");
  const route = parseRoute(location.hash);
  if (route.view === "run" && event.key === "/" && !typing) {
    event.preventDefault();
    app.querySelector<HTMLInputElement>("input[name=q]")?.focus();
    return;
  }
  if (route.view !== "check" || typing) return;
  const manifest = manifests.get(route.runId);
  const check = manifest?.checks.find((c) => c.id === route.checkId);
  const key = event.key;
  if (key === "j" || key === "k") {
    const nav = app.querySelector<HTMLAnchorElement>(key === "j" ? "a.nav.next" : "a.nav.prev");
    if (nav) location.hash = nav.getAttribute("href") ?? location.hash;
  } else if (key >= "1" && key <= "4") {
    const mode = VIEW_MODES[Number(key) - 1] as ViewMode;
    go({ ...route, mode });
  } else if (key === "a" || key === "r" || key === "u") {
    const action = key === "a" ? "approve" : key === "r" ? "reject" : "update";
    if (allowed(check, action)) void decideCurrent(action);
  } else if (key === "Escape") {
    go({
      view: "run",
      runId: route.runId,
      filter: listState?.filter ?? "attention",
      query: listState?.query ?? "",
    });
  }
});

reviewerButton?.addEventListener("click", () => {
  askReviewer();
});

installRegionsEditor({ app, toast, api }, () => parseRoute(location.hash).view === "regions");

// Leaving the region editor with unsaved changes asks first (the browser asks on reload or close).
let currentHash = location.hash;
window.addEventListener("hashchange", () => {
  const route = parseRoute(location.hash);
  const staying = route.view === "regions" && editing(route.runId, route.checkId);
  if (!staying && hasUnsavedRegions() && !window.confirm("Discard the unsaved region changes?")) {
    history.replaceState(null, "", currentHash);
    return;
  }
  currentHash = location.hash;
  void render();
});

void (async () => {
  if (!reviewer) {
    try {
      reviewer = (await api<{ reviewer: string }>("/api/config")).reviewer;
    } catch {
      reviewer = "";
    }
  }
  showReviewer();
  await render();
})();
