// Pure state of the region editor (runs in the browser: type-only imports). The reducer never mutates its input.
import type { CssRect, RegionRuleInput } from "../../core/schema/regions";
import type { RegionsEditorState, RegionType } from "../types";

/** Editor actions. */
export type EditorAction =
  | { type: "add"; rule: RegionRuleInput }
  | { type: "append"; rules: RegionRuleInput[] }
  | { type: "select"; index: number | null }
  | { type: "update"; index: number; patch: Record<string, unknown> }
  | { type: "retype"; index: number; to: RegionType }
  | { type: "remove"; index: number }
  | { type: "move"; index: number; delta: -1 | 1 }
  | { type: "tool"; tool: RegionType }
  | { type: "saved"; rules: RegionRuleInput[] };

/** Default fields of a new rule of each type (no `rect`, no `name`). */
const TYPE_DEFAULTS: Record<RegionType, Record<string, unknown>> = {
  ignore: {},
  tolerance: { maxDiffRatio: 0.01 },
  displacement: { maxShift: 10, maxDiffRatio: 0 },
  ai: { prompt: "" },
};

/** True when `value` is a finite number. */
function isNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Recursively sorts the keys of plain objects (arrays keep their order); other values are returned as-is. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => sortKeys(item));
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(obj)
        .sort()
        .map((key): [string, unknown] => [key, sortKeys(obj[key])]),
    );
  }
  return value;
}

/**
 * JSON of a value with object keys sorted (recursively, arrays keep their order), so that two rule lists with the
 * same content compare equal whatever the key order.
 */
export function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/**
 * New editor state: `{ checkId, rules: structuredClone(rules), selected: null, tool: "ai", saved: canonical(rules) }`.
 */
export function createEditor(checkId: string, rules: readonly RegionRuleInput[]): RegionsEditorState {
  return {
    checkId,
    rules: structuredClone([...rules]),
    selected: null,
    tool: "ai",
    saved: canonical(rules),
  };
}

/** True when the rules differ from the last loaded or saved ones (canonical(state.rules) !== state.saved). */
export function isDirty(state: RegionsEditorState): boolean {
  return canonical(state.rules) !== state.saved;
}

/**
 * A new rule of `type` on `rect`, with the defaults of its type:
 * - ignore: `{ type, rect }`
 * - tolerance: `{ type, rect, maxDiffRatio: 0.01 }`
 * - displacement: `{ type, rect, maxShift: 10, maxDiffRatio: 0 }`
 * - ai: `{ type, rect, prompt: "" }`
 * plus `name` when given.
 */
export function newRule(type: RegionType, rect: CssRect, name?: string): RegionRuleInput {
  const rule: Record<string, unknown> = { type, rect, ...TYPE_DEFAULTS[type] };
  if (name !== undefined) rule.name = name;
  return rule as RegionRuleInput;
}

/**
 * Applies an action and returns a new state (the input state and its rules are never mutated). Indexes out of range
 * leave the state unchanged (same object).
 * - add: appends the rule and selects it.
 * - append: appends all rules (nothing to append → unchanged) and selects the first appended one.
 * - select: sets `selected` (null, or an index in range).
 * - update: merges `patch` into the rule; a patch key whose value is `undefined` removes that key from the rule.
 * - retype: keeps `name`, `selector`, `rect`, `padding` and `optional` (those present), sets `type: to` and adds the defaults of
 *   the new type as in newRule (other fields dropped). Retyping to the same type leaves the state unchanged.
 * - remove: removes the rule; `selected` becomes null when it pointed at that rule, decreases by one when it pointed
 *   after it, else stays.
 * - move: swaps the rule with its neighbour at index + delta (unchanged when that is out of range); when `selected`
 *   was one of the two, it follows its rule.
 * - tool: sets `tool`.
 * - saved: `rules` = a clone of the given rules, `saved` = canonical(rules), `selected` kept when still in range,
 *   else null.
 */
export function reduce(state: RegionsEditorState, action: EditorAction): RegionsEditorState {
  switch (action.type) {
    case "add":
      return { ...state, rules: [...state.rules, action.rule], selected: state.rules.length };
    case "append": {
      if (action.rules.length === 0) return state;
      return { ...state, rules: [...state.rules, ...action.rules], selected: state.rules.length };
    }
    case "select": {
      const { index } = action;
      if (index !== null && (index < 0 || index >= state.rules.length)) return state;
      return { ...state, selected: index };
    }
    case "update": {
      const { index, patch } = action;
      const current = state.rules[index];
      if (current === undefined) return state;
      const next: Record<string, unknown> = { ...current };
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) delete next[key];
        else next[key] = value;
      }
      const rules = state.rules.map((item, i) => (i === index ? (next as RegionRuleInput) : item));
      return { ...state, rules };
    }
    case "retype": {
      const { index, to } = action;
      const current = state.rules[index];
      if (current === undefined || current.type === to) return state;
      const view = current as Record<string, unknown>;
      const kept: Record<string, unknown> = {};
      for (const key of ["name", "selector", "rect", "padding", "optional"]) {
        if (view[key] !== undefined) kept[key] = view[key];
      }
      const replacement = { ...kept, ...TYPE_DEFAULTS[to], type: to } as RegionRuleInput;
      const rules = state.rules.map((item, i) => (i === index ? replacement : item));
      return { ...state, rules };
    }
    case "remove": {
      const { index } = action;
      if (index < 0 || index >= state.rules.length) return state;
      let selected = state.selected;
      if (selected === index) selected = null;
      else if (selected !== null && selected > index) selected -= 1;
      const rules = state.rules.filter((_, i) => i !== index);
      return { ...state, rules, selected };
    }
    case "move": {
      const { index, delta } = action;
      const target = index + delta;
      if (index < 0 || index >= state.rules.length || target < 0 || target >= state.rules.length) {
        return state;
      }
      const rules = [...state.rules];
      const moving = rules[index];
      const other = rules[target];
      if (moving === undefined || other === undefined) return state;
      rules[index] = other;
      rules[target] = moving;
      let selected = state.selected;
      if (selected === index) selected = target;
      else if (selected === target) selected = index;
      return { ...state, rules, selected };
    }
    case "tool":
      return { ...state, tool: action.tool };
    case "saved": {
      const rules = structuredClone(action.rules);
      const current = state.selected;
      const selected = current !== null && current >= 0 && current < rules.length ? current : null;
      return { ...state, rules, selected, saved: canonical(rules) };
    }
  }
}

/**
 * Problems of one rule, in this order, as user-facing messages (empty array when valid):
 * - `name` present and its length is 0 or more than 120 → "Name must be 1–120 characters" (en dash U+2013)
 * - both `selector` and `rect` → "Use a rectangle or a selector, not both"; neither → "Draw the region on the capture"
 * - `rect` present with x < 0, y < 0, width <= 0 or height <= 0 → "The rectangle must have a positive size"
 * - `padding` present and not an integer from 0 to 200 → "Padding must be a whole number from 0 to 200"
 * - tolerance or displacement whose `maxDiffRatio` is not a number from 0 to 1 (a missing value is valid for
 *   displacement only, where it defaults to 0) → "Allowed difference must be between 0 and 1"
 * - displacement whose `maxShift` is not an integer from 1 to 500 → "Maximum shift must be a whole number from 1 to 500"
 * - ai whose `prompt` is not a string or is empty after trim → "Write the rule the AI should apply"; longer than
 *   2000 characters → "The rule is too long (2000 characters at most)"
 * "A number" means `typeof v === "number" && Number.isFinite(v)`.
 */
export function validateRule(rule: RegionRuleInput): string[] {
  const messages: string[] = [];
  const r = rule as Record<string, unknown>;

  const name = r.name;
  if (name !== undefined && (typeof name !== "string" || name.length === 0 || name.length > 120)) {
    messages.push("Name must be 1–120 characters");
  }

  const hasSelector = r.selector !== undefined;
  const hasRect = r.rect !== undefined;
  if (hasSelector && hasRect) {
    messages.push("Use a rectangle or a selector, not both");
  } else if (!hasSelector && !hasRect) {
    messages.push("Draw the region on the capture");
  }

  if (hasRect) {
    const rect = r.rect as CssRect;
    if (rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0) {
      messages.push("The rectangle must have a positive size");
    }
  }

  const padding = r.padding;
  if (
    padding !== undefined &&
    !(isNum(padding) && Number.isInteger(padding) && padding >= 0 && padding <= 200)
  ) {
    messages.push("Padding must be a whole number from 0 to 200");
  }

  if (rule.type === "tolerance" || rule.type === "displacement") {
    const ratio = r.maxDiffRatio;
    if (rule.type === "tolerance" || ratio !== undefined) {
      if (!isNum(ratio) || ratio < 0 || ratio > 1) {
        messages.push("Allowed difference must be between 0 and 1");
      }
    }
  }

  if (rule.type === "displacement") {
    const shift = r.maxShift;
    if (!isNum(shift) || !Number.isInteger(shift) || shift < 1 || shift > 500) {
      messages.push("Maximum shift must be a whole number from 1 to 500");
    }
  }

  if (rule.type === "ai") {
    const prompt = r.prompt;
    if (typeof prompt !== "string" || prompt.trim() === "") {
      messages.push("Write the rule the AI should apply");
    } else if (prompt.length > 2000) {
      messages.push("The rule is too long (2000 characters at most)");
    }
  }

  return messages;
}

/** Problems of every rule, keyed by index (only rules with problems). */
export function validateRules(rules: readonly RegionRuleInput[]): Record<number, string[]> {
  const problems: Record<number, string[]> = {};
  rules.forEach((rule, index) => {
    const messages = validateRule(rule);
    if (messages.length > 0) problems[index] = messages;
  });
  return problems;
}
