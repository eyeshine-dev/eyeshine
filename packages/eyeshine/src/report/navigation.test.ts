import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { CheckResult, RunManifest } from "../core/schema/manifest";
import { renderReport } from "./html";
import { checkHref, labelOf, renderIndex, searchText } from "./navigation";

function check(id: string, status: CheckResult["status"], extra: Partial<CheckResult> = {}): CheckResult {
  return {
    id,
    name: id,
    test: { title: "booking form", titlePath: ["Booking", "booking form"] },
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

const report = (checks: CheckResult[]): string =>
  renderReport({
    schemaVersion: 1,
    tool: { name: "eyeshine", version: "1.0.0" },
    run: { id: "run-1", runner: "playwright", startedAt: "2026-12-29T10:00:00.000Z" },
    checks,
    summary: {
      total: 0,
      passed: 0,
      failed: 0,
      new: 0,
      aiRescued: 0,
      aiRejected: 0,
      error: 0,
      pendingReview: 0,
    },
  } as RunManifest);

describe("searchText", () => {
  it("has the titles, the file, the project and the id, in lower case and without accents", () => {
    const text = searchText(
      check("menu--cafe.mobile", "passed", {
        name: "Página",
        variant: "mobile",
        test: { title: "Café", titlePath: ["Menú", "Café"], file: "tests/Menu.spec.ts" },
      }),
    );
    expect(text).toBe("menu cafe pagina tests/menu.spec.ts mobile menu--cafe.mobile");
  });
});

describe("labelOf", () => {
  it("only repeats what tells checks apart", () => {
    const labels = [
      check("b--form", "passed"),
      check("b--form_2", "passed"),
      check("b--form--cart", "passed", { name: "cart" }),
      check("b--form--cart_2.mobile", "passed", { name: "cart", variant: "mobile" }),
      check("b--form_2.mobile", "passed", { name: "b--form_2", variant: "mobile" }),
    ].map(labelOf);
    expect(labels).toEqual([
      "Booking › booking form",
      "Booking › booking form · #2",
      "Booking › booking form · cart",
      "Booking › booking form · cart · #2 · mobile",
      "Booking › booking form · #2 · mobile",
    ]);
  });
});

describe("renderIndex", () => {
  it("links every check, grouped by status in the order of the report", () => {
    const html = renderIndex([check("bad", "failed"), check("a", "passed"), check("b", "passed")]);
    expect([...html.matchAll(/<h2>(.+?)<\/h2>/g)].map((m) => m[1])).toEqual([
      'failed <span class="number">1</span>',
      'passed <span class="number">2</span>',
    ]);
    expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "#check-bad",
      "#check-a",
      "#check-b",
    ]);
    // Without the script the box would do nothing.
    expect(html).toContain('<form class="search" role="search" hidden>');
  });

  it("is not there when there is nothing to look for", () => {
    expect(renderIndex([check("a", "passed")])).toBe("");
    expect(report([check("a", "passed")])).not.toMatch(/<script|<nav/);
  });

  it("escapes what comes from the run", () => {
    const hostile = check('a"b c%<', "passed", { test: { title: "<i>", titlePath: ["<script>x</script>"] } });
    const html = renderIndex([hostile, check("b", "passed")]);
    expect(html).not.toMatch(/<script|<i>/);
    expect(html).toContain('href="#check-a%22b%20c%25%3C"');
    expect(decodeURIComponent(checkHref(hostile.id))).toBe(`#check-${hostile.id}`);
  });
});

describe("the script of the report", () => {
  it("is the only one that the page lets run, and has no data of the run", () => {
    const html = report([check("one", "passed"), check("two", "failed")]);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
    expect(scripts).toHaveLength(1);
    const hash = createHash("sha256")
      .update(scripts[0] ?? "")
      .digest("base64");
    expect(html).toContain(`content="script-src 'sha256-${hash}'; object-src 'none'; base-uri 'none'"`);
    expect(scripts[0]).not.toMatch(/one|two/);
    expect(() => new Function(scripts[0] ?? "")).not.toThrow();
  });
});
