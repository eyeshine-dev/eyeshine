import { describe, expect, it } from "vitest";
import type { CheckResult, RunManifest } from "../../core/schema/manifest";
import { regionsHref, renderCheckView } from "./render";
import { formatRoute, parseRoute } from "./state";

function check(extra: Partial<CheckResult> = {}): CheckResult {
  return {
    id: "home--page",
    name: "page",
    test: { title: "t", titlePath: ["home"] },
    fingerprint: "fp",
    status: "failed",
    baseline: { source: "exact" },
    artifacts: { baseline: "checks/home--page/baseline.png", actual: "checks/home--page/actual.png" },
    regions: [],
    clusters: [],
    durationMs: 1,
    ...extra,
  };
}

function manifestWith(c: CheckResult): RunManifest {
  return {
    schemaVersion: 1,
    tool: { name: "eyeshine", version: "1.0.0" },
    run: { id: "r1", runner: "playwright", startedAt: "2026-12-14T10:00:00.000Z" },
    summary: {
      total: 1,
      passed: 0,
      failed: 1,
      new: 0,
      aiRescued: 0,
      aiRejected: 0,
      error: 0,
      pendingReview: 0,
    },
    checks: [c],
  } as RunManifest;
}

describe("regions route", () => {
  it("parses and formats the region editor route", () => {
    expect(parseRoute("#/runs/r1/checks/a%2Fb/regions")).toEqual({
      view: "regions",
      runId: "r1",
      checkId: "a/b",
    });
    expect(parseRoute("#/runs/r1/checks/c/regions?mode=slider")).toEqual({
      view: "regions",
      runId: "r1",
      checkId: "c",
    });
    expect(parseRoute("#/runs/r1/checks/c/other")).toEqual({ view: "runs" });
    expect(formatRoute({ view: "regions", runId: "r 1", checkId: "a/b" })).toBe(
      "#/runs/r%201/checks/a%2Fb/regions",
    );
    expect(parseRoute(formatRoute({ view: "regions", runId: "r1", checkId: "x" }))).toEqual({
      view: "regions",
      runId: "r1",
      checkId: "x",
    });
  });

  it("links to the editor from the check view", () => {
    expect(regionsHref("r 1", "a/b")).toBe("#/runs/r%201/checks/a%2Fb/regions");
    const html = renderCheckView(manifestWith(check()), check(), "slider", { prev: null, next: null });
    expect(html).toContain(
      '<a class="mode" href="#/runs/r1/checks/home--page?mode=diff" data-mode="diff">Diff</a>' +
        '<a class="edit-regions" href="#/runs/r1/checks/home--page/regions">Edit regions</a></nav>',
    );
    const noActual = check({ artifacts: { baseline: "checks/home--page/baseline.png" } });
    expect(
      renderCheckView(manifestWith(noActual), noActual, "side-by-side", { prev: null, next: null }),
    ).not.toContain("Edit regions");
  });
});
