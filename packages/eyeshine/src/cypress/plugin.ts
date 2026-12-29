// Node side of the Cypress adapter: run lifecycle (before:run / after:run) and the tasks called by cy.matchVisual.
//
//   // cypress.config.ts
//   import { eyeshinePlugin } from "eyeshine/cypress/plugin";
//   export default defineConfig({ e2e: { setupNodeEvents(on, config) { eyeshinePlugin(on, config); return config; } } });
import { readFile, rm } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { aiReviewerFromConfig } from "../ai/reviewer";
import {
  type AiReviewer,
  type CheckIdentity,
  type CheckRequest,
  claimCheckId,
  collectRules,
  orRecordError,
  recordCheckError,
  runCheck,
  type UpdateMode,
} from "../core/check";
import { createRunId, detectCi, isCi } from "../core/ci";
import { type LoadedConfig, loadConfig } from "../core/config-loader";
import { formatRunSummary } from "../core/messages";
import { selectorsOf } from "../core/regions";
import { beginRun, finalizeRun } from "../core/run-store";
import type { CheckResult, CheckStatus } from "../core/schema/manifest";
import {
  type MeasuredRect,
  type RegionRule,
  type RegionRuleInput,
  RegionRuleSchema,
} from "../core/schema/regions";
import { VERSION } from "../version";

/** Options of cy.matchVisual that the node side needs. */
export interface CypressCheckOptions {
  regions?: RegionRuleInput[];
  ignore?: string[];
  threshold?: number;
  maxDiffRatio?: number;
}

/** Identity of a check, sent by the browser side. */
export interface CypressCheckTarget {
  /** `Cypress.spec.relative`. */
  spec: string;
  /** `Cypress.currentTest.titlePath` (describe titles + test title). */
  titlePath: string[];
  /** `Cypress.currentRetry`. */
  retry: number;
  name?: string;
  /**
   * 0-based position among the checks of the test with the same name. The browser side counts: its code starts again
   * with every execution of a spec, also in `cypress open`, where this side lives on.
   */
  index: number;
  options: CypressCheckOptions;
}

export interface CypressPrepared {
  id: string;
  /** Selectors whose rects the browser side must measure. */
  selectors: string[];
  stabilize: LoadedConfig["config"]["stabilize"];
}

export interface CypressCheckPayload extends CypressCheckTarget {
  id: string;
  /** Absolute PNG path reported by cy.screenshot (deleted after reading). */
  screenshotPath: string;
  dpr: number;
  selectorRects: Record<string, MeasuredRect[]>;
  /** Selectors that matched no element of the page. */
  unmatchedSelectors?: string[];
  browser: string;
  viewport: { width: number; height: number };
}

export interface CypressCheckResult {
  id: string;
  pass: boolean;
  status: CheckStatus;
  message: string;
}

export interface EyeshinePluginOptions {
  /** Explicit eyeshine config file (default: discovered from the Cypress project root). */
  configFile?: string;
  /** Print the run summary after the run (default true). */
  summary?: boolean;
  /**
   * Size the headless browser window above the viewport and pin the device scale factor, so viewport captures are
   * never cropped or scaled (default true). Disable it when you register `before:browser:launch` yourself: Cypress
   * keeps a single handler per event.
   */
  browserWindow?: boolean;
  /** Device scale factor forced on Chromium browsers (default 1). */
  deviceScaleFactor?: number;
  /** Environment used for CI detection, `EYESHINE_UPDATE` and AI keys (default `process.env`). */
  env?: Record<string, string | undefined>;
}

/** Launch options touched by the plugin (subset of Cypress.BeforeBrowserLaunchOptions). */
export interface BrowserLaunchOptions {
  args: string[];
  preferences: Record<string, unknown>;
}

/**
 * Window size larger than the viewport (Cypress' headless window is 1280×720 by default, which crops or scales a
 * 1280×800 viewport) and a fixed device scale factor for Chromium-family browsers.
 */
export function sizeBrowserWindow(
  browser: { family: string; name: string },
  launch: BrowserLaunchOptions,
  viewport: { width: number; height: number },
  deviceScaleFactor = 1,
): BrowserLaunchOptions {
  const width = Math.max(1920, viewport.width + 400);
  const height = Math.max(1080, viewport.height + 300);
  if (browser.name === "electron") {
    launch.preferences.width = width;
    launch.preferences.height = height;
  } else if (browser.family === "chromium") {
    launch.args = launch.args.filter(
      (a) => !a.startsWith("--window-size=") && !a.startsWith("--force-device-scale-factor="),
    );
    launch.args.push(`--window-size=${width},${height}`, `--force-device-scale-factor=${deviceScaleFactor}`);
  } else if (browser.family === "firefox") {
    launch.args.push(`--width=${width}`, `--height=${height}`);
  }
  return launch;
}

interface CypressOn {
  (event: "before:run" | "after:run", handler: (details: unknown) => Promise<void> | void): void;
  (
    event: "before:browser:launch",
    handler: (
      browser: { family: string; name: string },
      launch: BrowserLaunchOptions,
    ) => BrowserLaunchOptions,
  ): void;
  (event: "task", tasks: Record<string, (arg: never) => unknown>): void;
}

/**
 * The `on` function Cypress passes to `setupNodeEvents`. Cypress is an optional peer dependency, so its overloaded
 * `PluginEvents` type cannot be imported; a method signature keeps the parameters bivariant, which accepts it.
 */
export type CypressPluginOn = {
  register(event: string, handler: unknown): void;
}["register"];

interface CypressConfigLike {
  projectRoot: string;
  viewportWidth?: number;
  viewportHeight?: number;
  screenshotsFolder: string | false;
  /** Public variables (`expose` in Cypress 16+). */
  expose?: Record<string, unknown>;
  env?: Record<string, unknown>;
}

/** File stem used as the first title-path segment: "cypress/e2e/home.cy.ts" and "home.feature" → "home". */
export function specStem(spec: string): string {
  const base = (spec.split(/[\\/]/).pop() ?? spec).replace(/\.feature$/i, "");
  return base.replace(/\.(cy|spec|test)?\.?[cm]?[jt]sx?$/i, "").replace(/\.(cy|spec|test)$/i, "");
}

/** `test` metadata of a Cypress check (same shape and ids as the Playwright adapter). */
export function testMetaOf(target: CypressCheckTarget): CheckResult["test"] {
  const title = target.titlePath.at(-1) ?? "test";
  return {
    title,
    titlePath: [specStem(target.spec), ...target.titlePath],
    file: target.spec,
    retry: target.retry,
  };
}

/** Converts command options into validated region rules (ignore shorthand first). */
export function rulesFromCypressOptions(options: CypressCheckOptions): RegionRule[] {
  const ignore: RegionRuleInput[] = (options.ignore ?? []).map((selector) => ({ type: "ignore", selector }));
  return [...ignore, ...(options.regions ?? [])].map((rule) => RegionRuleSchema.parse(rule));
}

/** Update mode from `EYESHINE_UPDATE` (Cypress expose/env, then the process environment); default "missing". */
export function updateModeFrom(value: unknown): UpdateMode {
  return value === "all" || value === "changed" || value === "none" ? value : "missing";
}

/** Registers the eyeshine run lifecycle and tasks. Call it from `setupNodeEvents`. */
export function eyeshinePlugin(
  cypressOn: CypressPluginOn,
  cypressConfig: CypressConfigLike,
  options: EyeshinePluginOptions = {},
): void {
  const on = cypressOn as unknown as CypressOn;
  let loading: Promise<LoadedConfig> | undefined;
  const load = () => {
    loading ??= loadConfig({
      cwd: cypressConfig.projectRoot,
      ...(options.configFile ? { configFile: options.configFile } : {}),
    });
    return loading;
  };
  let reviewer: AiReviewer | undefined | null = null;
  /** Checks prepared but not compared yet: the browser side can fail in between (a screenshot error, a timeout). */
  const pending = new Map<string, CheckIdentity>();
  const identify = ({ rootDir, config }: LoadedConfig, target: CypressCheckTarget): CheckIdentity => ({
    rootDir,
    config,
    runner: "cypress",
    test: testMetaOf(target),
    ...(target.name !== undefined ? { name: target.name } : {}),
    index: target.index,
  });
  const env = options.env ?? process.env;
  const ci = detectCi(env);
  const inCi = isCi(env);

  if (options.browserWindow !== false) {
    on("before:browser:launch", (browser, launch) =>
      sizeBrowserWindow(
        browser,
        launch,
        { width: cypressConfig.viewportWidth ?? 1000, height: cypressConfig.viewportHeight ?? 660 },
        options.deviceScaleFactor ?? 1,
      ),
    );
  }

  on("before:run", async () => {
    const { rootDir, config } = await load();
    pending.clear();
    await beginRun(rootDir, config.outputDir, {
      id: createRunId(),
      runner: "cypress",
      startedAt: new Date().toISOString(),
      ...(ci ? { ci } : {}),
    });
  });

  on("after:run", async () => {
    const { rootDir, config } = await load();
    for (const check of pending.values()) {
      await recordCheckError(check, new Error("the test stopped before its screenshot was compared"));
    }
    pending.clear();
    const { manifest, dir } = await finalizeRun(rootDir, config.outputDir, { toolVersion: VERSION, config });
    if (options.summary !== false && manifest.summary.total > 0) {
      process.stdout.write(`\n${formatRunSummary(manifest, dir)}\n`);
    }
  });

  on("task", {
    "eyeshine:prepare": async (target: CypressCheckTarget): Promise<CypressPrepared> => {
      const loaded = await load();
      const { rootDir, config } = loaded;
      const check = identify(loaded, target);
      const id = await claimCheckId(check);
      const rules = await orRecordError(check, () =>
        collectRules(rootDir, config, id, rulesFromCypressOptions(target.options)),
      );
      pending.set(id, check);
      return { id, selectors: selectorsOf(rules), stabilize: config.stabilize };
    },

    "eyeshine:check": async (payload: CypressCheckPayload): Promise<CypressCheckResult> => {
      const loaded = await load();
      const { rootDir, config } = loaded;
      const check = identify(loaded, payload);
      pending.delete(payload.id);
      const { png, rules, ai } = await orRecordError(check, async () => {
        const png = await readScreenshot(cypressConfig, payload.screenshotPath);
        const rules = await collectRules(
          rootDir,
          config,
          payload.id,
          rulesFromCypressOptions(payload.options),
        );
        if (reviewer === null) reviewer = aiReviewerFromConfig(config, { rootDir, env });
        return { png, rules, ai: reviewer };
      });
      const comparison: CheckRequest["comparison"] = {};
      if (payload.options.threshold !== undefined) comparison.threshold = payload.options.threshold;
      if (payload.options.maxDiffRatio !== undefined) comparison.maxDiffRatio = payload.options.maxDiffRatio;
      const outcome = await runCheck({
        ...check,
        rules,
        capture: {
          png,
          dpr: payload.dpr,
          selectorRects: payload.selectorRects,
          ...(payload.unmatchedSelectors ? { unmatchedSelectors: payload.unmatchedSelectors } : {}),
          environment: { browser: payload.browser, viewport: payload.viewport, platform: process.platform },
        },
        updateMode: updateModeFrom(
          cypressConfig.expose?.EYESHINE_UPDATE ?? cypressConfig.env?.EYESHINE_UPDATE ?? env.EYESHINE_UPDATE,
        ),
        ci: inCi,
        comparison,
        ...(ai ? { ai } : {}),
      });
      return {
        id: outcome.check.id,
        pass: outcome.pass,
        status: outcome.check.status,
        message: outcome.message,
      };
    },
  });
}

/** Reads (then deletes) a screenshot, refusing paths outside the Cypress screenshots folder. */
async function readScreenshot(cypressConfig: CypressConfigLike, file: string): Promise<Uint8Array> {
  if (cypressConfig.screenshotsFolder === false) {
    throw new Error(
      "eyeshine needs Cypress screenshots: set `screenshotsFolder` in the Cypress configuration",
    );
  }
  const folder = resolve(cypressConfig.projectRoot, cypressConfig.screenshotsFolder);
  const target = resolve(file);
  const rel = relative(folder, target);
  if (rel === "" || rel.startsWith(`..${sep}`) || rel === ".." || !target.endsWith(".png")) {
    throw new Error(`eyeshine: unexpected screenshot path ${file}`);
  }
  const png = new Uint8Array(await readFile(target));
  await rm(target, { force: true });
  return png;
}
