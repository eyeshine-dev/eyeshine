import { describe, expect, it } from "vitest";
import type { AiVerdict } from "../core/schema/ai";
import type { CheckResult } from "../core/schema/manifest";
import { renderReview, renderVerdicts } from "./verdicts";

function check(extra: Partial<CheckResult> = {}): CheckResult {
  return {
    id: "home--page",
    name: "page",
    test: { title: "home", titlePath: ["home"] },
    fingerprint: "fp",
    status: "failed",
    baseline: { source: "exact" },
    artifacts: {},
    regions: [],
    clusters: [],
    durationMs: 1,
    ...extra,
  };
}

const verdict = (extra: Partial<AiVerdict>): AiVerdict => ({
  kind: "rescue",
  explanation: "x",
  provider: "openai-compatible",
  model: "qwen",
  cacheKey: "k",
  cached: false,
  ...extra,
});

describe("renderVerdicts", () => {
  it("renders nothing without verdicts", () => {
    expect(renderVerdicts(check())).toBe("");
    expect(renderVerdicts(check({ ai: { verdicts: [] } }))).toBe("");
  });

  it("renders every verdict with its target, decision and metadata", () => {
    const html = renderVerdicts(
      check({
        regions: [
          {
            index: 0,
            name: "clock",
            type: "ai",
            rect: null,
            diffPixels: 0,
            diffRatio: 0,
            passed: true,
            verdictIndex: 0,
          },
          {
            index: 1,
            selector: ".promo",
            type: "ai",
            rect: null,
            diffPixels: 0,
            diffRatio: 0,
            passed: false,
            verdictIndex: 1,
          },
        ],
        ai: {
          verdicts: [
            verdict({
              kind: "region",
              target: { type: "region", index: 0 },
              equivalent: true,
              confidence: 0.97,
              category: "dynamic-content",
              explanation: "Time <changed>",
              latencyMs: 812,
            }),
            verdict({
              kind: "region",
              target: { type: "region", index: 1 },
              equivalent: false,
              confidence: 0.5,
              explanation: "Closed",
              cached: true,
            }),
            verdict({
              kind: "rescue",
              target: { type: "image", index: 0 },
              explanation: "AI request failed: HTTP 503",
              error: "HTTP 503",
            }),
            verdict({
              kind: "explain",
              target: { type: "cluster", index: 1 },
              equivalent: false,
              explanation: "Price",
            }),
            verdict({
              kind: "region",
              target: { type: "region", index: 5 },
              equivalent: true,
              explanation: "orphan",
            }),
          ],
        },
      }),
    );
    const lines = html.split("\n");
    expect(lines.slice(0, 3)).toEqual(['<section class="verdicts">', "<h3>AI verdicts</h3>", "<ol>"]);
    expect(lines.slice(-2)).toEqual(["</ol>", "</section>"]);
    expect(lines[3]).toBe(
      '<li class="verdict verdict-equivalent"><span class="verdict-target">Region &quot;clock&quot;</span><span class="verdict-decision">equivalent</span><span class="verdict-confidence">0.97</span><span class="verdict-category">dynamic-content</span><p class="verdict-explanation">Time &lt;changed&gt;</p><p class="verdict-meta">openai-compatible/qwen · 812 ms</p></li>',
    );
    expect(lines[4]).toBe(
      '<li class="verdict verdict-different"><span class="verdict-target">Region .promo</span><span class="verdict-decision">different</span><span class="verdict-confidence">0.50</span><p class="verdict-explanation">Closed</p><p class="verdict-meta">openai-compatible/qwen · cached</p></li>',
    );
    expect(lines[5]).toBe(
      '<li class="verdict verdict-error"><span class="verdict-target">Whole screenshot</span><span class="verdict-decision">error</span><p class="verdict-explanation">AI request failed: HTTP 503</p><p class="verdict-meta">openai-compatible/qwen</p></li>',
    );
    expect(lines[6]).toContain('<span class="verdict-target">Area 2</span>');
    expect(lines[7]).toContain('<span class="verdict-target">Region #5</span>');
    expect(lines).toHaveLength(10);
  });
});

describe("renderReview", () => {
  it("renders pending and decided reviews", () => {
    expect(renderReview(check())).toBe("");
    expect(renderReview(check({ review: { required: false, evidenceHash: "h" } }))).toBe("");
    expect(renderReview(check({ id: "a<b", review: { required: true, evidenceHash: "h" } }))).toBe(
      '<p class="review review-pending">Pending review: decide in the review UI, or with <code>eyeshine update|approve|reject a&lt;b</code>.</p>',
    );
    const decided = check({
      review: {
        required: true,
        evidenceHash: "h",
        decision: {
          action: "approve",
          by: "raul",
          at: "2026-12-14T10:00:00.000Z",
          evidenceHash: "h",
          reason: "date is <dynamic>",
        },
      },
    });
    expect(renderReview(decided)).toBe(
      '<p class="review review-approve">Review: approved only this time by raul on 2026-12-14T10:00:00.000Z: date is &lt;dynamic&gt;</p>',
    );
  });
});
