// Pure state helpers of the review UI app (runs in the browser: nothing that needs Node).
import { compareIds } from "../../core/compare-ids";
import type { CheckResult, CheckStatus } from "../../core/schema/manifest";
import type { Route, StatusFilter, ViewMode } from "../types";
import { VIEW_MODES } from "../types";

/** Statuses in display order (worst first). */
export const STATUS_ORDER: readonly CheckStatus[] = [
  "error",
  "failed",
  "ai-rejected",
  "ai-rescued",
  "new",
  "passed",
];

/** True when `value` is a valid status filter: "all", "attention" or one of STATUS_ORDER. */
function isStatusFilter(value: string): value is StatusFilter {
  return value === "all" || value === "attention" || (STATUS_ORDER as readonly string[]).includes(value);
}

/** True when `value` is one of the comparison modes. */
function isViewMode(value: string): value is ViewMode {
  return (VIEW_MODES as readonly string[]).includes(value);
}

/**
 * Route of a `location.hash`. The hash without its leading "#" is split at the first "?" into a path and a query
 * (URLSearchParams). Path segments are split on "/", empty segments dropped, each decoded with decodeURIComponent; a
 * decoding error yields `{ view: "runs" }`.
 * - [] or ["runs"] → `{ view: "runs" }`
 * - ["runs", runId] → `{ view: "run", runId, filter, query }`: filter = query param `status` when it is "all",
 *   "attention" or a CheckStatus, else "attention"; query = param `q` or "".
 * - ["runs", runId, "checks", checkId] → `{ view: "check", runId, checkId, mode }`: mode = param `mode` when it is a
 *   ViewMode ("side-by-side", "slider", "overlay", "diff"), else "side-by-side".
 * - ["runs", runId, "checks", checkId, "regions"] → `{ view: "regions", runId, checkId }` (query ignored).
 * - anything else → `{ view: "runs" }`.
 */
export function parseRoute(hash: string): Route {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const q = raw.indexOf("?");
  const path = q < 0 ? raw : raw.slice(0, q);
  const params = new URLSearchParams(q < 0 ? "" : raw.slice(q + 1));
  const segments: string[] = [];
  for (const part of path.split("/")) {
    if (part === "") continue;
    try {
      segments.push(decodeURIComponent(part));
    } catch {
      return { view: "runs" };
    }
  }
  if (segments.length === 2 && segments[0] === "runs") {
    const status = params.get("status");
    return {
      view: "run",
      runId: segments[1] ?? "",
      filter: status !== null && isStatusFilter(status) ? status : "attention",
      query: params.get("q") ?? "",
    };
  }
  if (segments.length === 4 && segments[0] === "runs" && segments[2] === "checks") {
    const mode = params.get("mode");
    return {
      view: "check",
      runId: segments[1] ?? "",
      checkId: segments[3] ?? "",
      mode: mode !== null && isViewMode(mode) ? mode : "side-by-side",
    };
  }
  if (
    segments.length === 5 &&
    segments[0] === "runs" &&
    segments[2] === "checks" &&
    segments[4] === "regions"
  ) {
    return {
      view: "regions",
      runId: segments[1] ?? "",
      checkId: segments[3] ?? "",
    };
  }
  return { view: "runs" };
}

/**
 * Hash of a route (inverse of parseRoute), segments encoded with encodeURIComponent:
 * - runs → "#/runs"
 * - run → "#/runs/<runId>" + query built with URLSearchParams in this order: `status` (omitted when "attention"),
 *   `q` (omitted when empty); "?" + params when any.
 * - check → "#/runs/<runId>/checks/<checkId>" + "?mode=<mode>" unless mode is "side-by-side".
 * - regions → "#/runs/<runId>/checks/<checkId>/regions".
 */
export function formatRoute(route: Route): string {
  switch (route.view) {
    case "runs":
      return "#/runs";
    case "run": {
      const base = `#/runs/${encodeURIComponent(route.runId)}`;
      const p = new URLSearchParams();
      if (route.filter !== "attention") p.set("status", route.filter);
      if (route.query !== "") p.set("q", route.query);
      const s = p.toString();
      return s ? `${base}?${s}` : base;
    }
    case "check": {
      const base = `#/runs/${encodeURIComponent(route.runId)}/checks/${encodeURIComponent(route.checkId)}`;
      return route.mode === "side-by-side" ? base : `${base}?mode=${route.mode}`;
    }
    case "regions":
      return `#/runs/${encodeURIComponent(route.runId)}/checks/${encodeURIComponent(route.checkId)}/regions`;
  }
}

/** True when the status is not "passed" or the check has warnings. */
function needsAttention(check: CheckResult): boolean {
  return check.status !== "passed" || (check.warnings?.length ?? 0) > 0;
}

/** True when the check is AI-rescued, requires review and has no decision. */
export function isPending(check: CheckResult): boolean {
  return (
    check.status === "ai-rescued" && check.review?.required === true && check.review.decision === undefined
  );
}

/**
 * Checks shown for a filter and a search text, sorted by STATUS_ORDER then id (compareIds);
 * pending checks come before decided ones within "ai-rescued".
 * - filter "all": every check; "attention": every check that needsAttention; a status: that status only.
 * - query: trimmed and lower-cased; when not empty, keeps checks whose id, name or `test.titlePath.join(" › ")`
 *   (lower-cased) contains it.
 * Returns a new array.
 */
export function visibleChecks(
  checks: readonly CheckResult[],
  filter: StatusFilter,
  query: string,
): CheckResult[] {
  const needle = query.trim().toLowerCase();
  const matched = checks.filter((check) => {
    if (filter === "attention") {
      if (!needsAttention(check)) return false;
    } else if (filter !== "all" && check.status !== filter) {
      return false;
    }
    if (needle === "") return true;
    return (
      check.id.toLowerCase().includes(needle) ||
      check.name.toLowerCase().includes(needle) ||
      check.test.titlePath.join(" › ").toLowerCase().includes(needle)
    );
  });
  matched.sort((a, b) => {
    const rank = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status);
    if (rank !== 0) return rank;
    const pendingA = isPending(a);
    const pendingB = isPending(b);
    if (pendingA !== pendingB) return pendingA ? -1 : 1;
    return compareIds(a.id, b.id);
  });
  return matched;
}

/** Number of checks per filter: every CheckStatus (0 when absent), "all" and "attention" (needsAttention). */
export function filterCounts(checks: readonly CheckResult[]): Record<StatusFilter, number> {
  const counts: Record<StatusFilter, number> = {
    all: 0,
    attention: 0,
    error: 0,
    failed: 0,
    "ai-rejected": 0,
    "ai-rescued": 0,
    new: 0,
    passed: 0,
  };
  for (const check of checks) {
    counts.all += 1;
    counts[check.status] += 1;
    if (needsAttention(check)) counts.attention += 1;
  }
  return counts;
}

/**
 * The id `delta` positions away from `currentId` in `ids` (delta -1 = previous, +1 = next), or null when `currentId`
 * is not in `ids` or the target is outside the list (no wrapping).
 */
export function neighbour(ids: readonly string[], currentId: string, delta: number): string | null {
  const i = ids.indexOf(currentId);
  if (i < 0) return null;
  const j = i + delta;
  if (j < 0 || j >= ids.length) return null;
  return ids[j] ?? null;
}
