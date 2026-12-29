import { describe, expect, it } from "vitest";
import type { CheckResult } from "../../core/schema/manifest";
import { filterCounts, formatRoute, isPending, neighbour, parseRoute, visibleChecks } from "./state";

function check(id: string, status: CheckResult["status"], extra: Partial<CheckResult> = {}): CheckResult {
  return {
    id,
    name: id.split("--").at(-1) ?? id,
    test: { title: id, titlePath: ["home", `title ${id}`] },
    fingerprint: "fp",
    status,
    baseline: { source: "exact" },
    artifacts: {},
    regions: [],
    clusters: [],
    durationMs: 1,
    ...extra,
  };
}

describe("parseRoute / formatRoute", () => {
  it("parses every view", () => {
    for (const hash of ["", "#", "#/", "#/runs", "#runs"]) expect(parseRoute(hash)).toEqual({ view: "runs" });
    expect(parseRoute("#/runs/r1")).toEqual({ view: "run", runId: "r1", filter: "attention", query: "" });
    expect(parseRoute("#/runs/r1?status=ai-rescued&q=menu%20page")).toEqual({
      view: "run",
      runId: "r1",
      filter: "ai-rescued",
      query: "menu page",
    });
    expect(parseRoute("#/runs/r1?status=bogus")).toMatchObject({ filter: "attention" });
    expect(parseRoute("#/runs/r1?status=all")).toMatchObject({ filter: "all" });
    expect(parseRoute("#/runs/r1/checks/home--page")).toEqual({
      view: "check",
      runId: "r1",
      checkId: "home--page",
      mode: "side-by-side",
    });
    expect(parseRoute("#/runs/r1/checks/a%2Fb?mode=slider")).toEqual({
      view: "check",
      runId: "r1",
      checkId: "a/b",
      mode: "slider",
    });
    expect(parseRoute("#/runs/r1/checks/x?mode=zoom")).toMatchObject({ mode: "side-by-side" });
    expect(parseRoute("#/runs/%E0%A4%A")).toEqual({ view: "runs" });
    expect(parseRoute("#/elsewhere/1")).toEqual({ view: "runs" });
    expect(parseRoute("#/runs/r1/checks")).toEqual({ view: "runs" });
  });

  it("formats routes as the inverse of parseRoute", () => {
    expect(formatRoute({ view: "runs" })).toBe("#/runs");
    expect(formatRoute({ view: "run", runId: "r1", filter: "attention", query: "" })).toBe("#/runs/r1");
    expect(formatRoute({ view: "run", runId: "r1", filter: "failed", query: "menu page" })).toBe(
      "#/runs/r1?status=failed&q=menu+page",
    );
    expect(formatRoute({ view: "run", runId: "r 1", filter: "attention", query: "x" })).toBe(
      "#/runs/r%201?q=x",
    );
    expect(formatRoute({ view: "check", runId: "r1", checkId: "a/b", mode: "side-by-side" })).toBe(
      "#/runs/r1/checks/a%2Fb",
    );
    expect(formatRoute({ view: "check", runId: "r1", checkId: "c", mode: "overlay" })).toBe(
      "#/runs/r1/checks/c?mode=overlay",
    );
    const routes = [
      { view: "run", runId: "r1", filter: "all", query: "a&b=c" },
      { view: "check", runId: "r#1", checkId: "x?y", mode: "diff" },
    ] as const;
    for (const route of routes) expect(parseRoute(formatRoute(route))).toEqual(route);
  });
});

describe("checks", () => {
  const pending = check("b--rescued", "ai-rescued", { review: { required: true, evidenceHash: "h" } });
  const decided = check("a--rescued", "ai-rescued", {
    review: {
      required: true,
      evidenceHash: "h",
      decision: { action: "approve", by: "r", at: "2026-12-14T10:00:00.000Z", evidenceHash: "h" },
    },
  });
  const checks = [
    check("z--passed", "passed"),
    pending,
    check("m--new", "new"),
    decided,
    check("c--failed", "failed"),
    check("d--error", "error"),
    check("e--rejected", "ai-rejected", { name: "Menu Page" }),
    check("b--failed", "failed"),
  ];

  it("detects pending reviews", () => {
    expect(isPending(pending)).toBe(true);
    expect(isPending(decided)).toBe(false);
    expect(isPending(check("x", "ai-rescued"))).toBe(false);
    expect(isPending(check("x", "failed", { review: { required: true, evidenceHash: "h" } }))).toBe(false);
  });

  it("filters, searches and sorts", () => {
    expect(visibleChecks(checks, "attention", "").map((c) => c.id)).toEqual([
      "d--error",
      "b--failed",
      "c--failed",
      "e--rejected",
      "b--rescued",
      "a--rescued",
      "m--new",
    ]);
    expect(visibleChecks(checks, "all", "").at(-1)?.id).toBe("z--passed");
    expect(visibleChecks(checks, "failed", "").map((c) => c.id)).toEqual(["b--failed", "c--failed"]);
    expect(visibleChecks(checks, "all", "  menu page ").map((c) => c.id)).toEqual(["e--rejected"]);
    expect(visibleChecks(checks, "all", "TITLE Z").map((c) => c.id)).toEqual(["z--passed"]);
    expect(visibleChecks(checks, "all", "home › title m").map((c) => c.id)).toEqual(["m--new"]);
    expect(checks[0]?.id).toBe("z--passed"); // input untouched
  });

  it("counts checks per filter", () => {
    expect(filterCounts(checks)).toEqual({
      all: 8,
      attention: 7,
      error: 1,
      failed: 2,
      "ai-rejected": 1,
      "ai-rescued": 2,
      new: 1,
      passed: 1,
    });
    expect(filterCounts([])).toMatchObject({ all: 0, attention: 0, passed: 0 });
  });

  it("navigates without wrapping", () => {
    const ids = ["a", "b", "c"];
    expect(neighbour(ids, "b", 1)).toBe("c");
    expect(neighbour(ids, "b", -1)).toBe("a");
    expect(neighbour(ids, "c", 1)).toBeNull();
    expect(neighbour(ids, "a", -1)).toBeNull();
    expect(neighbour(ids, "zz", 1)).toBeNull();
  });
});

describe("needs attention", () => {
  it("includes passed checks with warnings", () => {
    const checks = [check("a", "passed"), check("b", "passed", { warnings: ["w"] }), check("c", "error")];
    expect(visibleChecks(checks, "attention", "").map((c) => c.id)).toEqual(["c", "b"]);
    expect(filterCounts(checks)).toMatchObject({ all: 3, attention: 2, passed: 2 });
  });
});
