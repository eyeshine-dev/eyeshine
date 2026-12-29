import { describe, expect, it } from "vitest";
import type { RegionRuleInput } from "../../core/schema/regions";
import type { TryRuleResult } from "../types";
import { renderRegionsPanel, renderRuleForm } from "./regions-panel";
import { renderTryBox, TRY_LABELS } from "./regions-try";

const verdict = {
  kind: "region" as const,
  target: { type: "region" as const, index: 0 },
  provider: "openai-compatible",
  model: "qwen <4>",
  cacheKey: "k",
  equivalent: true,
  confidence: 0.92,
  explanation: "ok",
  cached: false,
  latencyMs: 1830,
};

function result(extra: Partial<TryRuleResult> = {}): TryRuleResult {
  return {
    outcome: "accepted",
    message: "AI accepts the change (confidence 0.92): The <time> changed.",
    diffPixels: 66,
    rect: { x: 0, y: 0, width: 10, height: 10 },
    prompt: 'Judge the region "clock".\n"""\nAny time & date\n"""',
    verdict,
    ...extra,
  };
}

describe("renderTryBox", () => {
  it("labels every outcome", () => {
    expect(TRY_LABELS).toEqual({
      "no-change": "No change",
      accepted: "Accepted",
      rejected: "Rejected",
      unsure: "Unsure",
      error: "Error",
    });
  });

  it("renders the idle, running and failed states", () => {
    expect(renderTryBox({ status: "idle" }, true)).toBe(
      '<div class="try"><button type="button" data-action="try">Try this rule</button>' +
        '<p class="try-hint">Asks the AI about this region of the run, the way the next run will.</p></div>',
    );
    expect(renderTryBox({ status: "idle" }, false)).toContain(
      '<button type="button" data-action="try" disabled>Try this rule</button>',
    );
    expect(renderTryBox({ status: "running" }, true)).toBe(
      '<div class="try"><button type="button" data-action="try" disabled>Try this rule</button>' +
        '<p class="try-running" role="status">Asking the AI…</p></div>',
    );
    expect(renderTryBox({ status: "failed", message: "AI is not configured <ai>" }, true)).toContain(
      '<p class="try-result try-error" role="status">AI is not configured &lt;ai&gt;</p></div>',
    );
  });

  it("renders a verdict with its timing and the request sent", () => {
    expect(renderTryBox({ status: "done", result: result() }, true)).toBe(
      '<div class="try"><button type="button" data-action="try">Try this rule</button>' +
        '<p class="try-result try-accepted" role="status"><strong>Accepted</strong> ' +
        "AI accepts the change (confidence 0.92): The &lt;time&gt; changed.</p>" +
        '<p class="try-meta">openai-compatible · qwen &lt;4&gt; · 1830 ms</p>' +
        '<details class="try-prompt"><summary>Request sent</summary><pre>Judge the region &quot;clock&quot;.\n' +
        "&quot;&quot;&quot;\nAny time &amp; date\n&quot;&quot;&quot;</pre></details></div>",
    );
    const cached = renderTryBox(
      { status: "done", result: result({ outcome: "rejected", verdict: { ...verdict, cached: true } }) },
      true,
    );
    expect(cached).toContain('<p class="try-result try-rejected" role="status"><strong>Rejected</strong> ');
    expect(cached).toContain("· from the cache</p>");
  });

  it("omits the meta and the request when the model was not asked", () => {
    const html = renderTryBox(
      {
        status: "done",
        result: { outcome: "no-change", message: "No pixel changed.", diffPixels: 0, rect: null },
      },
      true,
    );
    expect(html).toContain(
      '<p class="try-result try-no-change" role="status"><strong>No change</strong> No pixel changed.</p></div>',
    );
    expect(html).not.toContain("try-meta");
    expect(html).not.toContain("<details");
  });
});

describe("rule form slot", () => {
  const ai: RegionRuleInput = { type: "ai", rect: { x: 1, y: 2, width: 3, height: 4 }, prompt: "p" };
  const ignore: RegionRuleInput = { type: "ignore", rect: { x: 1, y: 2, width: 3, height: 4 } };

  it("places the extra HTML right after the AI rule's prompt", () => {
    const html = renderRuleForm(ai, 0, 1, ["Bad"], "<div>TRY</div>");
    expect(html).toContain('p</textarea></label><div>TRY</div><details class="more">');
    expect(html).toContain('</details><p class="issue">Bad</p>');
    expect(renderRuleForm(ignore, 0, 1, [], "<div>TRY</div>")).not.toContain("TRY");
    expect(renderRuleForm(ai, 0, 1, [])).not.toContain("TRY");
  });

  it("passes the extra HTML through the panel to the selected rule", () => {
    expect(renderRegionsPanel([ai], 0, {}, "<div>TRY</div>")).toContain("</textarea></label><div>TRY</div>");
    expect(renderRegionsPanel([ai], null, {}, "<div>TRY</div>")).not.toContain("TRY");
  });
});
