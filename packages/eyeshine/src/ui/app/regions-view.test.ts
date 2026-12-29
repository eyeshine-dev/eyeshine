import { describe, expect, it } from "vitest";
import type { CheckResult } from "../../core/schema/manifest";
import type { RegionsEditorState } from "../types";
import { type RegionsViewInput, renderCanvas, renderRegionsView, renderToolbar } from "./regions-view";

function check(extra: Partial<CheckResult> = {}): CheckResult {
  return {
    id: "home--page",
    name: "page",
    test: { title: "t", titlePath: ["home"] },
    fingerprint: "fp",
    status: "failed",
    baseline: { source: "exact" },
    artifacts: { baseline: "checks/home--page/baseline.png", actual: "checks/home--page/actual.png" },
    image: { width: 2560, height: 1600, dpr: 2 },
    regions: [
      {
        index: 0,
        name: "clock <x>",
        type: "ai",
        rect: { x: 0, y: 0, width: 256, height: 160 },
        diffPixels: 0,
        diffRatio: 0,
        passed: true,
      },
      { index: 1, type: "ignore", selector: ".gone", rect: null, diffPixels: 0, diffRatio: 0, passed: true },
      {
        index: 2,
        type: "ignore",
        rect: { x: 2560, y: 0, width: 0, height: 0 },
        diffPixels: 0,
        diffRatio: 0,
        passed: true,
      },
    ],
    clusters: [
      { rect: { x: 1280, y: 800, width: 256, height: 160 }, pixelCount: 10 },
      { rect: { x: 0, y: 1440, width: 512, height: 160 }, pixelCount: 4 },
    ],
    durationMs: 1,
    ...extra,
  };
}

const state: RegionsEditorState = {
  checkId: "home--page",
  rules: [
    { type: "ai", name: "promo & co", rect: { x: 640, y: 400, width: 128, height: 80 }, prompt: "p" },
    { type: "ignore", selector: ".banner" },
    { type: "tolerance", rect: { x: 0, y: 720, width: 1280, height: 80 }, maxDiffRatio: 0.1 },
  ],
  selected: 0,
  tool: "tolerance",
  saved: "[]",
};

function input(extra: Partial<RegionsViewInput> = {}): RegionsViewInput {
  return {
    runId: "r1",
    check: check(),
    state,
    coverage: ["covered", "partial"],
    file: "eyeshine/regions/home--page.json",
    dirty: true,
    issues: 0,
    ...extra,
  };
}

describe("renderToolbar", () => {
  it("marks the current tool and enables save only for valid unsaved changes", () => {
    expect(renderToolbar(input())).toBe(
      '<div class="toolbar" role="toolbar" aria-label="Region tools">' +
        '<button type="button" data-tool="ignore" aria-pressed="false">Ignore</button>' +
        '<button type="button" data-tool="tolerance" aria-pressed="true">Tolerance</button>' +
        '<button type="button" data-tool="displacement" aria-pressed="false">Displacement</button>' +
        '<button type="button" data-tool="ai" aria-pressed="false">AI rule</button>' +
        '<button type="button" data-action="suggest">Suggest from changes</button>' +
        '<span class="spacer"></span>' +
        '<button type="button" data-action="revert">Revert</button>' +
        '<button type="button" data-action="save">Save</button>' +
        "</div>",
    );
    const clean = renderToolbar(input({ dirty: false, check: check({ clusters: [] }) }));
    expect(clean).toContain(
      '<button type="button" data-action="suggest" disabled>Suggest from changes</button>',
    );
    expect(clean).toContain('<button type="button" data-action="revert" disabled>Revert</button>');
    expect(clean).toContain('<button type="button" data-action="save" disabled>Save</button>');
    expect(renderToolbar(input({ issues: 1 }))).toContain(
      'data-action="revert">Revert</button><button type="button" data-action="save" disabled>',
    );
  });
});

describe("renderCanvas", () => {
  it("draws the capture, the run's regions, the changed areas and the edited rules", () => {
    const html = renderCanvas(input());
    expect(
      html.startsWith(
        '<div class="editor-canvas" data-width="1280" data-height="800" data-tool="tolerance">' +
          '<img src="/files/runs/r1/checks/home--page/actual.png" alt="Actual" draggable="false">',
      ),
    ).toBe(true);
    expect(html.endsWith("</div>")).toBe(true);
    expect(html).toContain(
      '<div class="run-region" style="left:0%;top:0%;width:10%;height:10%" title="clock &lt;x&gt; (this run)"></div>',
    );
    expect(html).toContain('title="ignore (this run)"');
    expect(html.match(/class="run-region"/g)).toHaveLength(2);
    expect(html).toContain(
      '<div class="cluster cluster-covered" style="left:50%;top:50%;width:10%;height:10%"></div>',
    );
    expect(html).toContain(
      '<div class="cluster cluster-partial" style="left:0%;top:90%;width:20%;height:10%"></div>',
    );
    expect(html).toContain(
      '<div class="region region-ai selected" data-index="0" style="left:50%;top:50%;width:10%;height:10%">' +
        '<span class="region-label">1. promo &amp; co</span>' +
        '<span class="handle handle-nw" data-handle="nw"></span><span class="handle handle-n" data-handle="n"></span>' +
        '<span class="handle handle-ne" data-handle="ne"></span><span class="handle handle-e" data-handle="e"></span>' +
        '<span class="handle handle-se" data-handle="se"></span><span class="handle handle-s" data-handle="s"></span>' +
        '<span class="handle handle-sw" data-handle="sw"></span><span class="handle handle-w" data-handle="w"></span>' +
        "</div>",
    );
    expect(html).toContain(
      '<div class="region region-tolerance" data-index="2" style="left:0%;top:90%;width:100%;height:10%">' +
        '<span class="region-label">3. Tolerance</span></div>',
    );
    expect(html).not.toContain('data-index="1"');
    expect(html.match(/data-handle=/g)).toHaveLength(8);
  });

  it("falls back to uncovered and refuses to draw without a capture", () => {
    expect(renderCanvas(input({ coverage: [] }))).toContain('<div class="cluster cluster-uncovered"');
    expect(renderCanvas(input({ check: check({ image: undefined }) }))).toBe(
      '<p class="empty">No capture to draw on.</p>',
    );
    expect(renderCanvas(input({ check: check({ artifacts: {} }) }))).toBe(
      '<p class="empty">No capture to draw on.</p>',
    );
  });
});

describe("renderRegionsView", () => {
  it("composes the page around the panel", () => {
    const html = renderRegionsView(input(), "<aside>panel</aside>");
    expect(
      html.startsWith(
        '<header class="check-header"><a class="back" href="#/runs/r1/checks/home--page">← home--page</a>' +
          '<h1>Regions</h1><code class="file">eyeshine/regions/home--page.json</code></header>' +
          '<div class="toolbar"',
      ),
    ).toBe(true);
    expect(html).toContain(
      '</div><p class="coverage">2 changed area(s): 1 covered, 1 partly covered, 0 not covered. Regions apply on the next run.</p>' +
        '<div class="regions-layout"><div class="editor-canvas"',
    );
    expect(html.endsWith("<aside>panel</aside></div>")).toBe(true);
    expect(renderRegionsView(input({ check: check({ clusters: [] }), coverage: [] }), "")).toContain(
      '<p class="coverage">No changed areas in this run.</p>',
    );
  });
});

describe("reach of the selected region", () => {
  const rect = { x: 640, y: 400, width: 128, height: 80 };
  const canvas = (rules: RegionsEditorState["rules"], selected: number | null = 0) =>
    renderCanvas(input({ state: { ...state, rules, selected } }));

  it("shows how far a displacement region looks", () => {
    const html = canvas([{ type: "displacement", rect, maxShift: 64 }]);
    expect(html).toContain(
      '<div class="reach region-displacement" style="left:45%;top:42%;width:20%;height:26%"></div>',
    );
  });

  it("is not drawn when it is the region itself, or when the region is not selected", () => {
    expect(canvas([{ type: "ignore", rect }])).not.toContain('class="reach');
    expect(canvas([{ type: "displacement", rect, maxShift: 64 }], null)).not.toContain('class="reach');
  });
});
