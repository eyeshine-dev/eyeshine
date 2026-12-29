import { describe, expect, it } from "vitest";
import type { RegionRuleInput } from "../../core/schema/regions";
import { renderRegionList, renderRegionsPanel, renderRuleForm, TYPE_LABELS } from "./regions-panel";

const rect = { x: 10, y: 20, width: 30, height: 40 };
const clock: RegionRuleInput = { type: "ai", name: "clock <b>", rect, prompt: 'Any "time" & date' };
const banner: RegionRuleInput = { type: "ignore", selector: "#promo > .banner" };
const list: RegionRuleInput = { type: "tolerance", rect, maxDiffRatio: 0.2, padding: 3 };
const card: RegionRuleInput = { type: "displacement", rect, maxShift: 12 };

describe("TYPE_LABELS", () => {
  it("names every type", () => {
    expect(TYPE_LABELS).toEqual({
      ignore: "Ignore",
      tolerance: "Tolerance",
      displacement: "Displacement",
      ai: "AI rule",
    });
  });
});

describe("renderRegionList", () => {
  it("lists the rules with escaped names and marks the selected one", () => {
    expect(renderRegionList([], null)).toBe(
      '<p class="empty">No regions yet. Pick a type and drag on the capture.</p>',
    );
    expect(renderRegionList([clock, banner], 1)).toBe(
      '<ol class="region-list">' +
        '<li class="region-item"><button type="button" data-select="0">1. clock &lt;b&gt;</button>' +
        '<span class="type type-ai">AI rule</span></li>' +
        '<li class="region-item selected"><button type="button" data-select="1">2. Ignore</button>' +
        '<span class="type type-ignore">Ignore</span></li>' +
        "</ol>",
    );
  });
});

describe("renderRuleForm", () => {
  it("renders an AI rule", () => {
    const html = renderRuleForm(clock, 0, 2, ["Write the rule <now>"]);
    expect(html.startsWith('<form class="rule" data-index="0">')).toBe(true);
    expect(html.endsWith("</form>")).toBe(true);
    expect(html).toContain('<label>Name <input name="name" value="clock &lt;b&gt;" maxlength="120"></label>');
    expect(html).toContain(
      '<label>Type <select name="type"><option value="ignore">Ignore</option><option value="tolerance">Tolerance</option>' +
        '<option value="displacement">Displacement</option><option value="ai" selected>AI rule</option></select></label>',
    );
    expect(html).toContain('<p class="target">x 10, y 20, 30 × 40 px</p>');
    expect(html).toContain(
      '<details class="more"><summary>More options</summary><label>Padding (px) <input name="padding" type="number" min="0" max="200" step="1" value="0"></label></details>',
    );
    expect(html).toContain(
      '<label>Rule for the AI <textarea name="prompt" rows="4" maxlength="2000" placeholder="What may change here, and what must stay the same">' +
        "Any &quot;time&quot; &amp; date</textarea></label>",
    );
    expect(html).toContain('<p class="issue">Write the rule &lt;now&gt;</p>');
    expect(html).not.toContain("maxDiffRatio");
    expect(html).toContain(
      '<div class="rule-actions"><button type="button" data-move="-1" disabled>Move up</button>' +
        '<button type="button" data-move="1">Move down</button>' +
        '<button type="button" data-action="remove">Delete</button></div>',
    );
  });

  it("renders the fields of tolerance, displacement and selector rules", () => {
    const tolerance = renderRuleForm(list, 1, 2, []);
    expect(tolerance).toContain('<label>Name <input name="name" value="" maxlength="120"></label>');
    expect(tolerance).toContain('<details class="more" open>');
    expect(tolerance).toContain('step="1" value="3"></label></details>');
    expect(tolerance).toContain(
      '<label>Allowed difference <input name="maxDiffRatio" type="number" min="0" max="1" step="0.001" value="0.2"></label>',
    );
    expect(tolerance).not.toContain("maxShift");
    expect(tolerance).not.toContain("textarea");
    expect(tolerance).not.toContain('class="issue"');
    expect(tolerance).toContain(
      'data-move="-1">Move up</button><button type="button" data-move="1" disabled>',
    );

    const displacement = renderRuleForm(card, 0, 1, []);
    expect(displacement).toContain(
      'name="maxDiffRatio" type="number" min="0" max="1" step="0.001" value="0">',
    );
    expect(displacement).toContain(
      '<label>Maximum shift (px) <input name="maxShift" type="number" min="1" max="500" step="1" value="12"></label>',
    );

    expect(renderRuleForm(banner, 0, 1, [])).toContain(
      '<p class="target">Selector <code>#promo &gt; .banner</code></p>',
    );
  });
});

describe("renderRegionsPanel", () => {
  it("shows the list and the selected rule's form with its issues", () => {
    const html = renderRegionsPanel([clock, banner], 0, { 0: ["Bad"] });
    expect(html.startsWith('<aside class="regions-panel"><h2>Regions (2)</h2><ol class="region-list">')).toBe(
      true,
    );
    expect(html).toContain('<form class="rule" data-index="0">');
    expect(html).toContain('<p class="issue">Bad</p>');
    expect(
      html.endsWith(
        '<p class="note">Regions are applied in this order on the next run. Rules written in the test code are not listed here.</p></aside>',
      ),
    ).toBe(true);
  });

  it("asks to select a rule when none is selected", () => {
    expect(renderRegionsPanel([clock], null, {})).toContain(
      '<p class="hint">Select a region to edit it.</p>',
    );
    expect(renderRegionsPanel([clock], 5, {})).toContain('<p class="hint">Select a region to edit it.</p>');
    expect(renderRegionsPanel([], null, {})).toContain(
      '<h2>Regions (0)</h2><p class="empty">No regions yet. Pick a type and drag on the capture.</p>',
    );
  });
});
