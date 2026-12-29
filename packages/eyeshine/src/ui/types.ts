// Shared types of the review UI: the local server (`eyeshine ui`) and the browser app (dist/ui/app.mjs).

import type { TryRuleResult } from "../ai/try-rule";
import type { CheckStatus, RunManifest } from "../core/schema/manifest";
import type { RegionRuleInput } from "../core/schema/regions";

/** One row of the run inbox. */
export interface RunListItem {
  id: string;
  runner: RunManifest["run"]["runner"];
  startedAt: string;
  finishedAt?: string;
  summary: RunManifest["summary"];
  ci?: NonNullable<RunManifest["run"]["ci"]>;
}

/** Comparison modes of the check detail. */
export type ViewMode = "side-by-side" | "slider" | "overlay" | "diff";

export const VIEW_MODES: readonly ViewMode[] = ["side-by-side", "slider", "overlay", "diff"];

/** Status filter of the check list: one status, or every check that needs attention. */
export type StatusFilter = CheckStatus | "all" | "attention";

/** Location of the app, kept in `location.hash`. */
export type Route =
  | { view: "runs" }
  | { view: "run"; runId: string; filter: StatusFilter; query: string }
  | { view: "check"; runId: string; checkId: string; mode: ViewMode }
  | { view: "regions"; runId: string; checkId: string };

/** Body of `POST /api/runs/<runId>/decisions`. */
export interface DecisionRequest {
  action: "approve" | "reject" | "update";
  checkIds: string[];
  by: string;
  reason?: string;
}

/** Answer of `POST /api/runs/<runId>/decisions`. */
export interface DecisionResponse {
  manifest: RunManifest;
  /** One human-readable line per decided check. */
  lines: string[];
}

/** Type of a region rule. */
export type RegionType = RegionRuleInput["type"];

export const REGION_TYPES: readonly RegionType[] = ["ignore", "tolerance", "displacement", "ai"];

/** Answer of `GET` and `PUT /api/runs/<runId>/checks/<checkId>/regions`. */
export interface RegionsResponse {
  /** Repo-relative path of the regions sidecar file (`<regionsDir>/<checkId>.json`). */
  path: string;
  /** True when the file exists (after a PUT: false when an empty list removed it). */
  exists: boolean;
  regions: RegionRuleInput[];
}

/** Body of `PUT /api/runs/<runId>/checks/<checkId>/regions`. */
export interface RegionsRequest {
  regions: RegionRuleInput[];
}

/** How much of a changed area the edited regions cover. */
export type CoverageStatus = "covered" | "partial" | "uncovered";

/** State of the region editor (pure; see app/regions-state.ts). */
export interface RegionsEditorState {
  checkId: string;
  /** Rules of the sidecar file being edited, in order (the engine applies them in order). */
  rules: RegionRuleInput[];
  /** Index of the selected rule, or null. */
  selected: number | null;
  /** Type of the rule a new drag creates. */
  tool: RegionType;
  /** Canonical JSON of the rules as last loaded or saved (unsaved changes = different canonical JSON). */
  saved: string;
}

export type { TryOutcome, TryRuleResult } from "../ai/try-rule";

/** Body of `POST /api/runs/<runId>/checks/<checkId>/regions/try`: one AI region to try. */
export interface TryRuleRequest {
  rule: {
    name?: string;
    rect: { x: number; y: number; width: number; height: number };
    padding?: number;
    prompt: string;
  };
}

/** State of the "Try this rule" box of the selected AI region. */
export type TryState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "done"; result: TryRuleResult }
  | { status: "failed"; message: string };
