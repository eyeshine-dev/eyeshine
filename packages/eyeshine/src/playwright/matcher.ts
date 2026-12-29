// `expect(page | locator).toMatchVisual(name?, options?)` for Playwright Test.
import { basename, dirname } from "node:path";
import { type Locator, type Page, test } from "@playwright/test";
import { aiReviewerFromConfig } from "../ai/reviewer";
import {
  type AiReviewer,
  type CheckIdentity,
  type CheckRequest,
  claimCheckId,
  collectRules,
  orRecordError,
  runCheck,
  type UpdateMode,
} from "../core/check";
import { isCi } from "../core/ci";
import { type LoadedConfig, loadConfig } from "../core/config-loader";
import { variantOf } from "../core/naming";
import { selectorsOf } from "../core/regions";
import { type RegionRule, type RegionRuleInput, RegionRuleSchema } from "../core/schema/regions";
import { capture } from "./capture";

export interface MatchVisualOptions {
  /** Region rules for this check (in addition to the regions sidecar file). */
  regions?: RegionRuleInput[];
  /** Shorthand for `{ type: "ignore", selector }` rules. */
  ignore?: string[];
  /** Capture the full scrollable page (pages only). */
  fullPage?: boolean;
  /** Per-check override of `comparison.threshold`. */
  threshold?: number;
  /** Per-check override of `comparison.maxDiffRatio`. */
  maxDiffRatio?: number;
  /** Screenshot timeout in ms. */
  timeout?: number;
}

interface MatcherState {
  isNot: boolean;
}

const configs = new Map<string, Promise<LoadedConfig>>();
const counters = new Map<string, number>();

const reviewers = new Map<string, AiReviewer | undefined>();

/** One AI reviewer per worker and config root, so the concurrency limit and the verdict cache are shared. */
function reviewerFor(loaded: LoadedConfig): AiReviewer | undefined {
  if (!reviewers.has(loaded.rootDir)) {
    reviewers.set(
      loaded.rootDir,
      aiReviewerFromConfig(loaded.config, { rootDir: loaded.rootDir, env: process.env }),
    );
  }
  return reviewers.get(loaded.rootDir);
}

function configFor(cwd: string): Promise<LoadedConfig> {
  let loaded = configs.get(cwd);
  if (!loaded) {
    loaded = loadConfig({ cwd });
    configs.set(cwd, loaded);
  }
  return loaded;
}

/** Test file name without directories, BDD feature suffixes, test-suffixes and extensions: "home.feature.spec.js" → "home". */
export function fileStem(file: string): string {
  return basename(file)
    .replace(/\.feature\.spec\.js$/i, "")
    .replace(/\.feature$/i, "")
    .replace(/\.(spec|test|e2e|cy)?\.?[cm]?[jt]sx?$/i, "")
    .replace(/\.(spec|test)$/i, "");
}

/** Converts matcher options into validated region rules (ignore shorthand first). */
export function rulesFromOptions(options: MatchVisualOptions): RegionRule[] {
  const ignore: RegionRuleInput[] = (options.ignore ?? []).map((selector) => ({ type: "ignore", selector }));
  return [...ignore, ...(options.regions ?? [])].map((rule) => RegionRuleSchema.parse(rule));
}

function updateModeOf(value: string | undefined): UpdateMode {
  return value === "all" || value === "changed" || value === "none" ? value : "missing";
}

export async function toMatchVisual(
  this: MatcherState,
  target: Page | Locator,
  nameOrOptions?: string | MatchVisualOptions,
  maybeOptions: MatchVisualOptions = {},
) {
  if (this.isNot) throw new Error("toMatchVisual() cannot be negated");
  const name = typeof nameOrOptions === "string" ? nameOrOptions : undefined;
  const options = typeof nameOrOptions === "object" ? nameOrOptions : maybeOptions;
  const info = test.info();

  const [file = "test", ...rest] = info.titlePath;
  const testMeta = {
    title: info.title,
    titlePath: [fileStem(file), ...rest],
    file: info.file,
    ...(info.project.name ? { project: info.project.name } : {}),
    retry: info.retry,
  };
  const counterKey = `${info.testId}:${info.retry}:${name ?? ""}`;
  const index = counters.get(counterKey) ?? 0;
  counters.set(counterKey, index + 1);

  const cwd = info.config.configFile ? dirname(info.config.configFile) : process.cwd();
  const loaded = await configFor(cwd);
  const { config, rootDir } = loaded;
  const variant = variantOf(info.project.name, info.repeatEachIndex);
  const identity: CheckIdentity = {
    rootDir,
    config,
    runner: "playwright",
    test: testMeta,
    ...(name !== undefined ? { name } : {}),
    index,
    ...(variant !== undefined ? { variant } : {}),
  };
  const id = await claimCheckId(identity);
  const { rules, captured, ai } = await orRecordError(identity, async () => {
    const rules = await collectRules(rootDir, config, id, rulesFromOptions(options));
    const captured = await capture(target, {
      stabilize: config.stabilize,
      selectors: selectorsOf(rules),
      ...(options.fullPage !== undefined ? { fullPage: options.fullPage } : {}),
      ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    });
    return { rules, captured, ai: reviewerFor(loaded) };
  });

  const comparison: CheckRequest["comparison"] = {};
  if (options.threshold !== undefined) comparison.threshold = options.threshold;
  if (options.maxDiffRatio !== undefined) comparison.maxDiffRatio = options.maxDiffRatio;

  const outcome = await runCheck({
    ...identity,
    rules,
    capture: captured,
    updateMode: updateModeOf(info.config.updateSnapshots),
    ci: isCi(),
    comparison,
    ...(ai ? { ai } : {}),
  });

  // `<name>-expected/actual/diff.png` triplets are rendered as an image comparison by Playwright's HTML reporter.
  await info.attach(`${id}-actual.png`, { path: outcome.files.actual, contentType: "image/png" });
  if (outcome.files.baseline) {
    await info.attach(`${id}-expected.png`, { path: outcome.files.baseline, contentType: "image/png" });
  }
  if (outcome.files.diff)
    await info.attach(`${id}-diff.png`, { path: outcome.files.diff, contentType: "image/png" });
  if (outcome.check.status === "new" || outcome.check.status === "ai-rescued") {
    info.annotations.push({ type: `eyeshine:${outcome.check.status}`, description: outcome.message });
  }
  for (const warning of outcome.check.warnings ?? []) {
    info.annotations.push({ type: "eyeshine:warning", description: warning });
  }

  return {
    pass: outcome.pass,
    name: "toMatchVisual",
    message: () => outcome.message,
  };
}
