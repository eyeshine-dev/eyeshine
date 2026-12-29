import { describe, expect, it } from "vitest";
import type { CheckResult, RunManifest } from "../../core/schema/manifest";
import type { RunListItem, StatusFilter } from "../types";
import {
  artifactUrl,
  checkHref,
  renderCheckView,
  renderRunList,
  renderRunView,
  runHref,
  statusBadge,
} from "./render";

const summary = {
  total: 4,
  passed: 1,
  failed: 1,
  new: 0,
  aiRescued: 1,
  aiRejected: 1,
  error: 0,
  pendingReview: 1,
};

function check(id: string, status: CheckResult["status"], extra: Partial<CheckResult> = {}): CheckResult {
  return {
    id,
    name: id.split("--").at(-1) ?? id,
    test: { title: "t", titlePath: ["home", "whole <page>"] },
    fingerprint: "fp",
    status,
    baseline: { source: "exact" },
    artifacts: {
      baseline: `checks/${id}/baseline.png`,
      actual: `checks/${id}/actual.png`,
      diff: `checks/${id}/diff.png`,
    },
    regions: [],
    clusters: [],
    durationMs: 1,
    ...extra,
  };
}

const rescued = check("home--page", "ai-rescued", {
  review: { required: true, evidenceHash: "h" },
  message: "AI <rescued>",
});
const manifest: RunManifest = {
  schemaVersion: 1,
  tool: { name: "eyeshine", version: "0.0.0" },
  run: { id: "r<1>", runner: "cypress", startedAt: "2026-12-14T10:00:00.000Z" },
  checks: [
    rescued,
    check("menu--page", "failed"),
    check("book--form", "passed"),
    check("x--y", "ai-rejected"),
  ],
  summary,
};
const counts: Record<StatusFilter, number> = {
  attention: 3,
  all: 4,
  error: 0,
  failed: 1,
  "ai-rejected": 1,
  "ai-rescued": 1,
  new: 0,
  passed: 1,
};

describe("helpers", () => {
  it("builds URLs and badges", () => {
    expect(artifactUrl("r 1", "checks/home page/actual.png")).toBe(
      "/files/runs/r%201/checks/home%20page/actual.png",
    );
    expect(statusBadge("ai-rescued")).toBe('<span class="badge status-ai-rescued">ai-rescued</span>');
    expect(runHref("r1", "attention", "")).toBe("#/runs/r1");
    expect(runHref("r1", "failed", "a b")).toBe("#/runs/r1?status=failed&q=a+b");
    expect(runHref("r1", "attention", "x")).toBe("#/runs/r1?q=x");
    expect(checkHref("r1", "a/b", "side-by-side")).toBe("#/runs/r1/checks/a%2Fb");
    expect(checkHref("r1", "c", "slider")).toBe("#/runs/r1/checks/c?mode=slider");
  });
});

describe("renderRunList", () => {
  it("renders an empty inbox", () => {
    expect(renderRunList([])).toBe('<p class="empty">No runs yet. Run your tests, then reload.</p>');
  });

  it("renders runs with their counts", () => {
    const runs: RunListItem[] = [
      { id: "r<1>", runner: "playwright", startedAt: "2026-12-14T10:00:00.000Z", summary },
      {
        id: "r2",
        runner: "cypress",
        startedAt: "2026-12-14T09:00:00.000Z",
        summary: {
          ...summary,
          total: 6,
          passed: 6,
          failed: 0,
          aiRescued: 0,
          aiRejected: 0,
          pendingReview: 0,
        },
      },
    ];
    const html = renderRunList(runs);
    expect(html.startsWith('<ul class="runs">')).toBe(true);
    expect(html.endsWith("</ul>")).toBe(true);
    expect(html).toContain('<li class="run"><a href="#/runs/r%3C1%3E">');
    expect(html).toContain('<span class="run-id">r&lt;1&gt;</span>');
    expect(html).toContain('<span class="run-meta">playwright · 2026-12-14T10:00:00.000Z</span>');
    expect(html).toContain(
      '<span class="count status-failed">1 failed</span><span class="count status-ai-rejected">1 ai-rejected</span><span class="count status-ai-rescued">1 ai-rescued</span><span class="count pending">1 pending</span>',
    );
    expect(html).toContain('<span class="count status-passed">all 6 passed</span>');
    expect(html).not.toContain("0 new");
    expect(html.match(/<li class="run">/g)).toHaveLength(2);
  });
});

describe("renderRunView", () => {
  it("renders the header, filters, search and rows", () => {
    const visible = [manifest.checks[1] as CheckResult, rescued];
    const html = renderRunView(manifest, "attention", 'say "hi"', visible, counts);
    expect(html).toContain('<a class="back" href="#/runs">← Runs</a>');
    expect(html).toContain("<h1>r&lt;1&gt;</h1>");
    expect(html).toContain(
      '<button type="button" data-action="approve-pending">Approve 1 pending only this time</button>',
    );
    expect(html).toContain(
      '<a class="filter active" href="#/runs/r%3C1%3E?q=say+%22hi%22" data-filter="attention">Needs attention <span>(3)</span></a>',
    );
    expect(html).toContain('data-filter="all">All <span>(4)</span></a>');
    expect(html).toContain('data-filter="failed">Failed <span>(1)</span></a>');
    expect(html).not.toContain('data-filter="new"');
    expect(html).not.toContain('data-filter="error"');
    const order = ["attention", "all", "failed", "ai-rejected", "ai-rescued", "passed"].map((f) =>
      html.indexOf(`data-filter="${f}"`),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain(
      '<input type="search" name="q" value="say &quot;hi&quot;" placeholder="Filter checks" aria-label="Filter checks">',
    );
    expect(html).toContain(
      '<li class="check-row status-failed"><a href="#/runs/r%3C1%3E/checks/menu--page">',
    );
    expect(html).toContain(
      '<li class="check-row status-ai-rescued pending"><a href="#/runs/r%3C1%3E/checks/home--page">',
    );
    expect(html).toContain(
      '<span class="badge status-ai-rescued">ai-rescued</span><span class="check-title">home › whole &lt;page&gt;</span><span class="check-name">page</span></a></li>',
    );
    expect(html.indexOf("menu--page")).toBeLessThan(html.indexOf("checks/home--page"));
  });

  it("tells the projects of a check apart, and shows the warnings of the run", () => {
    const mobile = { ...rescued, id: "home--page.mobile", variant: "mobile" };
    const html = renderRunView({ ...manifest, warnings: ['Selector ".a > b"'] }, "all", "", [mobile], counts);
    expect(html).toContain('<span class="check-name">page · mobile</span>');
    expect(html).toContain('</header><p class="warning">⚠ Selector &quot;.a &gt; b&quot;</p><nav');
  });

  it("shows the current filter even without checks, and an empty list", () => {
    const noPending = { ...manifest, summary: { ...summary, pendingReview: 0 } };
    const html = renderRunView(noPending, "new", "", [], counts);
    expect(html).toContain(
      '<a class="filter active" href="#/runs/r%3C1%3E?status=new" data-filter="new">New <span>(0)</span></a>',
    );
    expect(html).toContain('<p class="empty">No checks match.</p>');
    expect(html).not.toContain("approve-pending");
  });
});

describe("renderCheckView", () => {
  const run = "/files/runs/r%3C1%3E/checks/home--page";

  it("renders the side-by-side view with review, verdicts and the decision form", () => {
    const html = renderCheckView(manifest, rescued, "side-by-side", { prev: "a--b", next: null });
    expect(html).toContain('<a class="back" href="#/runs/r%3C1%3E">← r&lt;1&gt;</a>');
    expect(html).toContain("<h1>home--page</h1>");
    expect(html).toContain('<span class="badge status-ai-rescued">ai-rescued</span>');
    expect(html).toContain('<p class="message">AI &lt;rescued&gt;</p>');
    expect(html).toContain('<a class="nav prev" href="#/runs/r%3C1%3E/checks/a--b">← Previous</a>');
    expect(html).not.toContain("nav next");
    expect(html).toContain(
      '<a class="mode active" href="#/runs/r%3C1%3E/checks/home--page" data-mode="side-by-side">Side by side</a>',
    );
    expect(html).toContain(
      '<a class="mode" href="#/runs/r%3C1%3E/checks/home--page?mode=overlay" data-mode="overlay">Overlay</a>',
    );
    expect(html).toContain('<div class="compare compare-side-by-side">');
    expect(html).toContain(
      `<figure><img src="${run}/baseline.png" alt="Baseline"><figcaption>Baseline</figcaption></figure>`,
    );
    expect(html).toContain(
      `<figure><img src="${run}/actual.png" alt="Actual"><figcaption>Actual</figcaption></figure>`,
    );
    expect(html).toContain(
      `<figure><img src="${run}/diff.png" alt="Diff"><figcaption>Diff</figcaption></figure>`,
    );
    expect(html).toContain('class="review review-pending"');
    expect(html).toContain('<form class="decide" data-check="home--page">');
    expect(html).toContain('<input name="reason" placeholder="Reason (optional)" aria-label="Reason">');
    expect([...html.matchAll(/name="action" value="(\w+)">([^<]+)</g)].map((m) => [m[1], m[2]])).toEqual([
      ["update", "Approve and make it the new baseline"],
      ["approve", "Approve only this time, keep the current baseline"],
      ["reject", "Reject, it is a bug"],
    ]);
    expect(html).toContain('<p class="hint">New baseline: for a change that stays.');
  });

  it("renders the slider, overlay and diff modes", () => {
    const slider = renderCheckView(manifest, rescued, "slider", { prev: null, next: "z" });
    expect(slider).toContain(
      `<div class="slider" style="--split:50%"><img class="slider-base" src="${run}/baseline.png" alt="Baseline"><img class="slider-top" src="${run}/actual.png" alt="Actual"><input type="range" min="0" max="100" value="50" aria-label="Slider position" data-slider></div>`,
    );
    expect(slider).toContain('<a class="nav next" href="#/runs/r%3C1%3E/checks/z?mode=slider">Next →</a>');
    const overlay = renderCheckView(manifest, rescued, "overlay", { prev: null, next: null });
    expect(overlay).toContain(
      `<div class="overlay" style="--opacity:0.5"><img src="${run}/baseline.png" alt="Baseline"><img class="overlay-top" src="${run}/actual.png" alt="Actual"><input type="range" min="0" max="100" value="50" aria-label="Opacity" data-opacity></div>`,
    );
    const noDiff = check("menu--page", "failed", { artifacts: { baseline: "b.png", actual: "a.png" } });
    expect(renderCheckView(manifest, noDiff, "diff", { prev: null, next: null })).toContain(
      '<p class="empty">No diff image.</p>',
    );
  });

  it("adapts the form to the status and handles new checks", () => {
    const failed = renderCheckView(manifest, manifest.checks[1] as CheckResult, "side-by-side", {
      prev: null,
      next: null,
    });
    expect(failed).toContain('value="update"');
    expect(failed).not.toContain('value="approve"');
    const passed = renderCheckView(manifest, manifest.checks[2] as CheckResult, "side-by-side", {
      prev: null,
      next: null,
    });
    expect(passed).not.toContain('<form class="decide"');
    const fresh = check("new--one", "new", { artifacts: { actual: "checks/new--one/actual.png" } });
    const html = renderCheckView(manifest, fresh, "slider", { prev: null, next: null });
    expect(html).toContain(
      '<figure><img src="/files/runs/r%3C1%3E/checks/new--one/actual.png" alt="Actual"><figcaption>New baseline</figcaption></figure>',
    );
    expect(html).not.toContain("data-slider");
    expect(html).not.toContain('<form class="decide"');
  });
});

describe("warnings, rejected rescues and checks that could not run", () => {
  const warned = check("book--form", "passed", { warnings: ['Selector "a > b" matches no element'] });

  it("counts rejected rescues in the inbox", () => {
    const html = renderRunList([
      {
        id: "r1",
        runner: "playwright",
        startedAt: "2026-12-14T10:00:00.000Z",
        summary: { ...summary, pendingReview: 0, rejected: 1 },
      },
    ]);
    expect(html).toContain('<span class="count status-failed">1 rejected</span>');
  });

  it("marks rows with warnings and shows them in the check view", () => {
    const row = renderRunView(manifest, "all", "", [warned, rescued], counts);
    expect(row.match(/class="warning"/g)).toHaveLength(1);
    expect(row).toContain('title="Selector &quot;a &gt; b&quot; matches no element">⚠</span>');
    expect(renderCheckView(manifest, warned, "side-by-side", { prev: null, next: null })).toContain(
      '<p class="message warning">⚠ Selector &quot;a &gt; b&quot; matches no element</p>',
    );
  });

  it("does not call the capture of a broken check a new baseline, nor offers decisions on it", () => {
    const broken = check("menu--page", "error", { artifacts: { actual: "menu--page/actual.png" } });
    const html = renderCheckView(manifest, broken, "side-by-side", { prev: null, next: null });
    expect(html).toContain("<figcaption>Actual</figcaption>");
    expect(html).not.toContain("New baseline");
    expect(html).not.toContain('class="decide"');
  });
});
