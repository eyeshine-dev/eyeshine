// Turns user region rules (CSS pixels, selectors) into engine regions (image pixels), and loads/saves the
// region sidecar files written by the review UI.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { clampRect, scaleRect } from "../engine/image";
import type { EngineRegion, RegionOutcome } from "../engine/types";
import type { ResolvedConfig } from "./schema/config";
import type { CheckResult, RegionResult } from "./schema/manifest";
import type { CssRect, MeasuredRect, RegionRule } from "./schema/regions";
import { RegionRuleSchema, RegionsFileSchema } from "./schema/regions";

/** One resolved target of a rule: the rule itself plus the CSS rect it points at (null when nothing matched). */
interface Target {
  rule: RegionRule;
  cssRect: MeasuredRect | null;
}

const NO_SHADOW = { top: 0, right: 0, bottom: 0, left: 0 };

/** The rect with `pad` pixels more on every side, plus its shadow. */
function grow(rect: CssRect, pad: number, shadow: NonNullable<MeasuredRect["shadow"]>): CssRect {
  const { x, y, width, height } = rect;
  return {
    x: x - pad - shadow.left,
    y: y - pad - shadow.top,
    width: width + 2 * pad + shadow.left + shadow.right,
    height: height + 2 * pad + shadow.top + shadow.bottom,
  };
}

/** True when `error` is a Node.js ENOENT ("no such file or directory") failure. */
function isNotFoundError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export interface ResolveRegionsInput {
  rules: readonly RegionRule[];
  /** Device pixel ratio of the screenshot (CSS px → image px factor). */
  dpr: number;
  imageWidth: number;
  imageHeight: number;
  /**
   * CSS rects, relative to the screenshot's top-left corner, of every element matched by each selector used in
   * `rules`, measured at capture time. A selector that is missing or maps to [] matched nothing.
   */
  selectorRects: Readonly<Record<string, readonly MeasuredRect[]>>;
}

export interface ResolvedRegions {
  /** Regions for the engine (only targets that exist inside the image). */
  engine: EngineRegion[];
  /** One entry per resolved target, in order, ready for the manifest. */
  results: RegionResult[];
  /** The rule of each result (same order and length as `results`). */
  rules: RegionRule[];
}

/**
 * Resolves rules into concrete regions.
 *
 * Targets, in rule order: a `rect` rule gives one target; a `selector` rule gives one target per matched rect, in the
 * order of `selectorRects[selector]`, or one target with `rect: null` when it matched nothing. Each target gets the
 * next `index` (0, 1, 2… across all rules).
 *
 * For every target:
 * - image rect = the CSS rect grown by `rule.padding` (default 0) on every side and, for `displacement` rules, by the
 *   shadow of the element (it moves with it), then `scaleRect(…, dpr)` clipped with `clampRect` to the image; null when nothing is left or the selector matched nothing;
 * - result = `{ index, name?, type, selector?, rect, diffPixels: 0, diffRatio: 0, passed: true }` (`name` and
 *   `selector` only when the rule has them);
 * - when the rect is not null, an engine region `{ index, kind: type, rect }` is added, plus `maxDiffRatio` for
 *   `tolerance` and `displacement` rules and, for `displacement` rules, `maxShift: Math.max(1, Math.round(rule.maxShift
 *   * dpr))` and `measured: true` when the target is a selector and
 *   `core` (the CSS rect scaled and clipped, without growing it) when the rect was grown.
 */
export function resolveRegions(input: ResolveRegionsInput): ResolvedRegions {
  const targets: Target[] = [];
  for (const rule of input.rules) {
    if (rule.rect !== undefined) {
      targets.push({ rule, cssRect: rule.rect });
    } else if (rule.selector !== undefined) {
      const rects = input.selectorRects[rule.selector];
      if (rects === undefined || rects.length === 0) {
        targets.push({ rule, cssRect: null });
      } else {
        for (const cssRect of rects) {
          targets.push({ rule, cssRect });
        }
      }
    } else {
      throw new TypeError("A region needs exactly one target: `selector` or `rect`.");
    }
  }

  const engine: EngineRegion[] = [];
  const results: RegionResult[] = [];
  const rules: RegionRule[] = [];
  let index = 0;
  for (const { rule, cssRect } of targets) {
    rules.push(rule);
    const pad = rule.padding ?? 0;
    const shadow = (rule.type === "displacement" ? cssRect?.shadow : undefined) ?? NO_SHADOW;
    const grown = cssRect === null ? null : grow(cssRect, pad, shadow);
    const toImage = (rect: CssRect) =>
      clampRect(scaleRect(rect, input.dpr), input.imageWidth, input.imageHeight);
    const imageRect = grown === null ? null : toImage(grown);
    const isGrown =
      cssRect !== null && grown !== null && (grown.width > cssRect.width || grown.height > cssRect.height);
    const core = isGrown ? toImage(cssRect) : null;
    results.push({
      index,
      ...(rule.name !== undefined ? { name: rule.name } : {}),
      type: rule.type,
      ...(rule.selector !== undefined ? { selector: rule.selector } : {}),
      rect: imageRect,
      diffPixels: 0,
      diffRatio: 0,
      passed: true,
    });
    if (imageRect !== null) {
      engine.push({
        index,
        kind: rule.type,
        rect: imageRect,
        ...(rule.type === "tolerance" || rule.type === "displacement"
          ? { maxDiffRatio: rule.maxDiffRatio }
          : {}),
        ...(rule.type === "displacement"
          ? {
              maxShift: Math.max(1, Math.round(rule.maxShift * input.dpr)),
              ...(rule.selector !== undefined ? { measured: true } : {}),
              ...(core !== null ? { core } : {}),
            }
          : {}),
      });
    }
    index += 1;
  }
  return { engine, results, rules };
}

/**
 * Copies engine outcomes into results with the same `index`: `diffPixels`, `diffRatio`, `passed` and `shift` (only
 * when the outcome has one). Results without an outcome are returned unchanged. Returns new objects.
 */
export function applyOutcomes(
  results: readonly RegionResult[],
  outcomes: readonly RegionOutcome[],
): RegionResult[] {
  return results.map((result) => {
    const outcome = outcomes.find((candidate) => candidate.index === result.index);
    if (outcome === undefined) {
      return result;
    }
    return {
      ...result,
      diffPixels: outcome.diffPixels,
      diffRatio: outcome.diffRatio,
      passed: outcome.passed,
      ...(outcome.shift ? { shift: outcome.shift } : {}),
    };
  });
}

/**
 * One warning per rule whose selector is in `unmatched` (selectors that matched no element of the page), without
 * repetitions; rules with `optional: true` are skipped. A misspelt selector would otherwise go unnoticed: its rule
 * does nothing, and nobody knows until the area changes.
 */
export function unmatchedWarnings(rules: readonly RegionRule[], unmatched: readonly string[]): string[] {
  const warnings = rules.flatMap((rule) =>
    rule.selector !== undefined && rule.optional !== true && unmatched.includes(rule.selector)
      ? [
          `Selector "${rule.selector}" (${rule.type} region${rule.name !== undefined ? ` "${rule.name}"` : ""}) matches no element: the rule was not applied`,
        ]
      : [],
  );
  return [...new Set(warnings)];
}

/** Rules of the configuration for every check (`ignore` first). Most pages lack some of their elements: optional. */
export function projectRules(config: Pick<ResolvedConfig, "ignore" | "regions">): RegionRule[] {
  const ignored = config.ignore.map((selector): RegionRule => ({ type: "ignore", selector }));
  return [...ignored, ...config.regions].map((rule) => ({ ...rule, optional: true }));
}

/**
 * One warning per rule of the configuration whose selector was seen in no compared check, without repetitions; rules
 * with `optional: true` are skipped. A single page cannot tell a misspelt selector from an element that it does not
 * have, and running one test would warn about all the others, so this is only for runs where a check differs from its
 * baseline: there, a rule that does nothing can be the reason. New checks and errors were not compared and have no
 * regions: they say nothing about the rules.
 */
export function unusedProjectRules(
  config: Pick<ResolvedConfig, "ignore" | "regions">,
  checks: readonly Pick<CheckResult, "regions" | "status">[],
): string[] {
  if (!checks.some(({ status }) => status === "failed" || status === "ai-rejected")) return [];
  const seen = new Set(
    checks.flatMap(({ regions }) =>
      regions.flatMap(({ selector, rect }) => (rect && selector ? [selector] : [])),
    ),
  );
  const rules: RegionRule[] = [
    ...config.ignore.map((selector): RegionRule => ({ type: "ignore", selector })),
    ...config.regions,
  ];
  const warnings = rules.flatMap(({ selector, type, optional }) =>
    selector === undefined || optional === true || seen.has(selector)
      ? []
      : [
          `Selector "${selector}" (${type} region of the configuration) matched nothing in any compared check`,
        ],
  );
  return [...new Set(warnings)];
}

/** Collects the distinct selectors used by the rules, in first-appearance order. */
export function selectorsOf(rules: readonly RegionRule[]): string[] {
  const seen = new Set<string>();
  const selectors: string[] = [];
  for (const rule of rules) {
    if (rule.selector !== undefined && !seen.has(rule.selector)) {
      seen.add(rule.selector);
      selectors.push(rule.selector);
    }
  }
  return selectors;
}

/**
 * Loads `<regionsDir>/<checkId>.json` (resolved against rootDir unless absolute) and returns its validated rules
 * (`RegionsFileSchema`). Returns [] when the file does not exist.
 * @throws {Error} when the file is invalid JSON, fails validation, or its `checkId` differs from `checkId`.
 */
export async function loadRegionsFile(
  rootDir: string,
  regionsDir: string,
  checkId: string,
): Promise<RegionRule[]> {
  const file = join(resolve(rootDir, regionsDir), `${checkId}.json`);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error: unknown) {
    if (isNotFoundError(error)) {
      return [];
    }
    throw error;
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(text);
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Regions file ${file} is not valid JSON: ${reason}`);
  }
  const result = RegionsFileSchema.safeParse(parsedJson);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    throw new Error(`Regions file ${file} is invalid: ${issues}`);
  }
  const parsed = result.data;
  if (parsed.checkId !== checkId) {
    throw new Error(
      `Regions file ${file} belongs to checkId ${JSON.stringify(parsed.checkId)}, expected ${JSON.stringify(checkId)}.`,
    );
  }
  return parsed.regions;
}

/**
 * Writes `<regionsDir>/<checkId>.json` atomically (temporary file + rename), creating directories, as
 * `{ "$schema": "https://cdn.jsdelivr.net/npm/eyeshine/schemas/regions.schema.json", "version": 1, "checkId": ..., "regions": [...] }`
 * with 2-space indentation and a trailing newline. Rules are validated first. Returns the absolute file path.
 */
export async function saveRegionsFile(
  rootDir: string,
  regionsDir: string,
  checkId: string,
  rules: readonly RegionRule[],
): Promise<string> {
  const validated = rules.map((rule) => RegionRuleSchema.parse(rule));
  const dir = resolve(rootDir, regionsDir);
  const file = join(dir, `${checkId}.json`);
  await mkdir(dir, { recursive: true });
  const content = `${JSON.stringify(
    {
      $schema: "https://cdn.jsdelivr.net/npm/eyeshine/schemas/regions.schema.json",
      version: 1,
      checkId,
      regions: validated,
    },
    null,
    2,
  )}\n`;
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, content, "utf8");
  await rename(temporary, file);
  return file;
}
