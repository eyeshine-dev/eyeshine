import { describe, expect, it } from "vitest";
import type { RegionRuleInput } from "../../core/schema/regions";
import {
  canonical,
  createEditor,
  isDirty,
  newRule,
  reduce,
  validateRule,
  validateRules,
} from "./regions-state";

const rect = { x: 10, y: 20, width: 30, height: 40 };
const clock: RegionRuleInput = { type: "ai", name: "clock", rect, prompt: "Any time of day" };
const banner: RegionRuleInput = { type: "ignore", selector: ".banner" };
const list: RegionRuleInput = {
  type: "tolerance",
  rect: { x: 0, y: 0, width: 5, height: 5 },
  maxDiffRatio: 0.2,
};

describe("canonical", () => {
  it("ignores key order but not array order", () => {
    expect(canonical({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
    expect(canonical([2, 1])).toBe("[2,1]");
    expect(canonical({ x: "s", y: null })).toBe('{"x":"s","y":null}');
  });
});

describe("createEditor / isDirty", () => {
  it("starts clean, with a copy of the rules", () => {
    const rules = [clock];
    const state = createEditor("home--page", rules);
    expect(state).toEqual({
      checkId: "home--page",
      rules: [clock],
      selected: null,
      tool: "ai",
      saved: canonical([clock]),
    });
    expect(state.rules[0]).not.toBe(clock);
    expect(isDirty(state)).toBe(false);
    expect(
      isDirty({ ...state, rules: [{ prompt: "Any time of day", rect, name: "clock", type: "ai" }] }),
    ).toBe(false);
    expect(isDirty({ ...state, rules: [] })).toBe(true);
  });
});

describe("newRule", () => {
  it("applies the defaults of each type", () => {
    expect(newRule("ignore", rect)).toEqual({ type: "ignore", rect });
    expect(newRule("tolerance", rect)).toEqual({ type: "tolerance", rect, maxDiffRatio: 0.01 });
    expect(newRule("displacement", rect, "card")).toEqual({
      type: "displacement",
      name: "card",
      rect,
      maxShift: 10,
      maxDiffRatio: 0,
    });
    expect(newRule("ai", rect, "area-1")).toEqual({ type: "ai", name: "area-1", rect, prompt: "" });
  });
});

describe("reduce", () => {
  const base = createEditor("c", [clock, banner, list]);

  it("adds, appends and selects", () => {
    const added = reduce(base, { type: "add", rule: newRule("ignore", rect) });
    expect(added.rules).toHaveLength(4);
    expect(added.selected).toBe(3);
    expect(base.rules).toHaveLength(3);
    const appended = reduce(base, { type: "append", rules: [newRule("ai", rect), newRule("ai", rect)] });
    expect(appended.rules).toHaveLength(5);
    expect(appended.selected).toBe(3);
    expect(reduce(base, { type: "append", rules: [] })).toBe(base);
    expect(reduce(base, { type: "select", index: 2 }).selected).toBe(2);
    expect(reduce(base, { type: "select", index: null }).selected).toBeNull();
    expect(reduce(base, { type: "select", index: 3 })).toBe(base);
  });

  it("updates a rule and removes keys set to undefined", () => {
    const updated = reduce(base, {
      type: "update",
      index: 0,
      patch: { prompt: "Only the time", name: undefined },
    });
    expect(updated.rules[0]).toEqual({ type: "ai", rect, prompt: "Only the time" });
    expect(base.rules[0]).toEqual(clock);
    expect(isDirty(updated)).toBe(true);
    expect(reduce(base, { type: "update", index: 9, patch: { name: "x" } })).toBe(base);
  });

  it("retypes a rule, keeping its name and target", () => {
    expect(reduce(base, { type: "retype", index: 0, to: "tolerance" }).rules[0]).toEqual({
      type: "tolerance",
      name: "clock",
      rect,
      maxDiffRatio: 0.01,
    });
    expect(reduce(base, { type: "retype", index: 1, to: "displacement" }).rules[1]).toEqual({
      type: "displacement",
      selector: ".banner",
      maxShift: 10,
      maxDiffRatio: 0,
    });
    expect(
      reduce(createEditor("c", [{ type: "ignore", rect, padding: 4 }]), {
        type: "retype",
        index: 0,
        to: "ai",
      }).rules[0],
    ).toEqual({ type: "ai", rect, padding: 4, prompt: "" });
    expect(
      reduce(createEditor("c", [{ type: "ignore", selector: ".ad", optional: true }]), {
        type: "retype",
        index: 0,
        to: "tolerance",
      }).rules[0],
    ).toEqual({ type: "tolerance", selector: ".ad", optional: true, maxDiffRatio: 0.01 });
    expect(reduce(base, { type: "retype", index: 0, to: "ai" })).toBe(base);
  });

  it("removes a rule and keeps the selection on the same rule", () => {
    const selectedLast = reduce(base, { type: "select", index: 2 });
    expect(reduce(selectedLast, { type: "remove", index: 0 })).toMatchObject({
      rules: [banner, list],
      selected: 1,
    });
    expect(reduce(selectedLast, { type: "remove", index: 2 })).toMatchObject({
      rules: [clock, banner],
      selected: null,
    });
    const selectedFirst = reduce(base, { type: "select", index: 0 });
    expect(reduce(selectedFirst, { type: "remove", index: 1 }).selected).toBe(0);
  });

  it("moves a rule and the selection follows it", () => {
    const selected = reduce(base, { type: "select", index: 1 });
    expect(reduce(selected, { type: "move", index: 1, delta: -1 })).toMatchObject({
      rules: [banner, clock, list],
      selected: 0,
    });
    expect(reduce(selected, { type: "move", index: 0, delta: 1 })).toMatchObject({
      rules: [banner, clock, list],
      selected: 0,
    });
    expect(reduce(selected, { type: "move", index: 2, delta: -1 }).selected).toBe(2);
    expect(reduce(selected, { type: "move", index: 0, delta: -1 })).toBe(selected);
    expect(reduce(selected, { type: "move", index: 2, delta: 1 })).toBe(selected);
  });

  it("changes the tool and records a save", () => {
    expect(reduce(base, { type: "tool", tool: "ignore" }).tool).toBe("ignore");
    const edited = reduce(reduce(base, { type: "select", index: 2 }), { type: "remove", index: 0 });
    const saved = reduce(edited, { type: "saved", rules: edited.rules });
    expect(isDirty(saved)).toBe(false);
    expect(saved.selected).toBe(1);
    expect(
      reduce(reduce(base, { type: "select", index: 2 }), { type: "saved", rules: [clock] }).selected,
    ).toBeNull();
  });
});

describe("validateRule", () => {
  it("accepts valid rules", () => {
    expect(validateRule(clock)).toEqual([]);
    expect(validateRule(banner)).toEqual([]);
    expect(validateRule({ type: "displacement", rect, maxShift: 1 })).toEqual([]);
  });

  it("explains every problem in order", () => {
    expect(
      validateRule({
        type: "displacement",
        name: "",
        selector: ".x",
        rect: { x: -1, y: 0, width: 0, height: 10 },
        padding: 2.5,
        maxDiffRatio: 2,
        maxShift: 0,
      }),
    ).toEqual([
      "Name must be 1–120 characters",
      "Use a rectangle or a selector, not both",
      "The rectangle must have a positive size",
      "Padding must be a whole number from 0 to 200",
      "Allowed difference must be between 0 and 1",
      "Maximum shift must be a whole number from 1 to 500",
    ]);
    expect(validateRule({ type: "ai", prompt: "   " } as RegionRuleInput)).toEqual([
      "Draw the region on the capture",
      "Write the rule the AI should apply",
    ]);
    expect(validateRule({ type: "ai", rect, prompt: "x".repeat(2001) })).toEqual([
      "The rule is too long (2000 characters at most)",
    ]);
    expect(validateRule({ type: "tolerance", rect } as RegionRuleInput)).toEqual([
      "Allowed difference must be between 0 and 1",
    ]);
    expect(validateRule({ type: "tolerance", rect, maxDiffRatio: Number.NaN })).toEqual([
      "Allowed difference must be between 0 and 1",
    ]);
    expect(validateRule({ type: "ignore", name: "n".repeat(121), rect })).toEqual([
      "Name must be 1–120 characters",
    ]);
  });
});

describe("validateRules", () => {
  it("keys the problems by index", () => {
    expect(validateRules([clock, { type: "ai", rect, prompt: "" }, banner])).toEqual({
      1: ["Write the rule the AI should apply"],
    });
    expect(validateRules([])).toEqual({});
  });
});
