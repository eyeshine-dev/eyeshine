import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkIdFor } from "../core/check";
import { buildFingerprint } from "../core/naming";
import type { RunManifest } from "../core/schema/manifest";
import { createImage, encodePng } from "../engine/image";
import {
  type CypressCheckPayload,
  type CypressCheckResult,
  type CypressPrepared,
  eyeshinePlugin,
  rulesFromCypressOptions,
  sizeBrowserWindow,
  specStem,
  testMetaOf,
  updateModeFrom,
} from "./plugin";

describe("identity", () => {
  it("derives the same check ids as the Playwright adapter", () => {
    expect(specStem("cypress/e2e/home.cy.ts")).toBe("home");
    expect(specStem("cypress\\e2e\\menu.spec.js")).toBe("menu");
    expect(specStem("e2e/features/home.feature")).toBe("home");
    expect(specStem("login.feature.cy.ts")).toBe("login.feature");
    const meta = testMetaOf({
      spec: "cypress/e2e/home.cy.ts",
      titlePath: ["home", "whole page"],
      retry: 1,
      index: 0,
      options: {},
    });
    expect(meta).toEqual({
      title: "whole page",
      titlePath: ["home", "home", "whole page"],
      file: "cypress/e2e/home.cy.ts",
      retry: 1,
    });
    expect(checkIdFor(meta, "page", 0)).toBe("home--home--whole-page--page");
  });

  it("converts options into rules and reads the update mode", () => {
    expect(
      rulesFromCypressOptions({
        ignore: [".ad"],
        regions: [{ type: "ai", selector: ".x", prompt: "p" }],
      }).map((r) => r.type),
    ).toEqual(["ignore", "ai"]);
    expect(() => rulesFromCypressOptions({ regions: [{ type: "nope" } as never] })).toThrow();
    expect([
      updateModeFrom("all"),
      updateModeFrom("none"),
      updateModeFrom(undefined),
      updateModeFrom("x"),
    ]).toEqual(["all", "none", "missing", "missing"]);
  });
});

describe("sizeBrowserWindow", () => {
  it("makes the window larger than the viewport and pins the scale factor", () => {
    const chrome = sizeBrowserWindow(
      { family: "chromium", name: "chrome" },
      { args: ["--window-size=800,600"], preferences: {} },
      { width: 1280, height: 800 },
    );
    expect(chrome.args).toEqual(["--window-size=1920,1100", "--force-device-scale-factor=1"]);
    const electron = sizeBrowserWindow(
      { family: "chromium", name: "electron" },
      { args: [], preferences: {} },
      { width: 2000, height: 1000 },
      2,
    );
    expect(electron.preferences).toEqual({ width: 2400, height: 1300 });
    const firefox = sizeBrowserWindow(
      { family: "firefox", name: "firefox" },
      { args: [], preferences: {} },
      { width: 375, height: 667 },
    );
    expect(firefox.args).toEqual(["--width=1920", "--height=1080"]);
  });
});

describe("eyeshinePlugin", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "eyeshine-cy-"));
    await writeFile(join(root, "eyeshine.config.json"), "{}");
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function register() {
    const handlers: Record<string, (...args: never[]) => unknown> = {};
    let tasks: Record<string, (arg: never) => unknown> = {};
    const on = ((event: string, arg: unknown) => {
      if (event === "task") tasks = arg as typeof tasks;
      else handlers[event] = arg as (...args: never[]) => unknown;
    }) as Parameters<typeof eyeshinePlugin>[0];
    eyeshinePlugin(
      on,
      {
        projectRoot: root,
        screenshotsFolder: "cypress/screenshots",
        viewportWidth: 1280,
        viewportHeight: 800,
      },
      { summary: false, env: {} },
    );
    return {
      handlers,
      prepare: (arg: unknown) => (tasks["eyeshine:prepare"] as (a: unknown) => Promise<CypressPrepared>)(arg),
      check: (arg: unknown) => (tasks["eyeshine:check"] as (a: unknown) => Promise<CypressCheckResult>)(arg),
    };
  }

  async function shot(name: string, dot = false): Promise<string> {
    const img = createImage(20, 10);
    if (dot) img.data.set([0, 0, 0, 255], (5 * 20 + 5) * 4);
    const dir = join(root, "cypress/screenshots/home.cy.ts/eyeshine");
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${name}.png`);
    await writeFile(file, encodePng(img));
    return file;
  }

  const target = {
    spec: "cypress/e2e/home.cy.ts",
    titlePath: ["home", "page"],
    retry: 0,
    name: "hero",
    index: 0,
    options: { ignore: [".clock"] },
  };

  it("registers the run lifecycle and the browser window sizing", () => {
    const { handlers } = register();
    expect(Object.keys(handlers).sort()).toEqual(["after:run", "before:browser:launch", "before:run"]);
  });

  it("prepares checks with stable ids", async () => {
    const { prepare } = register();
    const first = await prepare(target);
    expect(first).toMatchObject({ id: "home--home--page--hero", selectors: [".clock"] });
    expect(first.stabilize.animations).toBe("disabled");
    expect((await prepare({ ...target, index: 1 })).id).toBe("home--home--page--hero_2");
    // `cypress open` runs the spec again without a new process: the same check keeps its id.
    expect((await prepare(target)).id).toBe("home--home--page--hero");
  });

  it("refuses two tests with the same id, and records both", async () => {
    const { prepare, handlers } = register();
    await (handlers["before:run"] as () => Promise<void>)();
    await prepare(target);
    await expect(prepare({ ...target, titlePath: ["home", "Page!"] })).rejects.toThrow(
      'Two checks would share the baseline "home--home--page--hero": "home › Page!" (name "hero") in cypress/e2e/home.cy.ts and "home › page" (name "hero") in cypress/e2e/home.cy.ts. Give one of them a name, or change its title.',
    );
    const { checks } = await runChecks(handlers);
    expect(checks.map((c) => c.id)).toEqual([
      "home--home--page--hero",
      expect.stringMatching(/^home--home--page--hero_clash-[0-9a-f]{8}$/),
    ]);
  });

  it("creates the baseline, then compares, and deletes the screenshots", async () => {
    const { prepare, check, handlers } = register();
    await (handlers["before:run"] as () => Promise<void>)();
    const payload = async (dot: boolean): Promise<CypressCheckPayload> => {
      const prepared = await prepare(target);
      return {
        ...target,
        id: prepared.id,
        screenshotPath: await shot(`s${dot}`, dot),
        dpr: 1,
        selectorRects: { ".clock": [] },
        browser: "chrome",
        viewport: { width: 1280, height: 800 },
      };
    };
    const first = await payload(false);
    expect(await check(first)).toMatchObject({ id: "home--home--page--hero", pass: true, status: "new" });
    expect(existsSync(first.screenshotPath)).toBe(false);
    expect(
      existsSync(
        join(
          root,
          "eyeshine/baselines",
          buildFingerprint({
            browser: "chrome",
            viewport: { width: 1280, height: 800 },
            dpr: 1,
            platform: process.platform,
          }),
          "home--home--page--hero.png",
        ),
      ),
    ).toBe(true);
    const second = await payload(true);
    expect(await check(second)).toMatchObject({ pass: false, status: "failed" });
    await (handlers["after:run"] as () => Promise<void>)();
    expect(existsSync(join(root, ".eyeshine/latest.json"))).toBe(true);
  });

  async function runChecks(handlers: Record<string, unknown>) {
    await (handlers["after:run"] as () => Promise<void>)();
    const latest = JSON.parse(await readFile(join(root, ".eyeshine/latest.json"), "utf8")) as {
      manifest: string;
    };
    return JSON.parse(await readFile(join(root, ".eyeshine", latest.manifest), "utf8")) as RunManifest;
  }
  const payloadOf = (id: string, screenshotPath: string): CypressCheckPayload => ({
    ...target,
    id,
    screenshotPath,
    dpr: 1,
    selectorRects: { ".clock": [] },
    unmatchedSelectors: [".clock"],
    browser: "chrome",
    viewport: { width: 1280, height: 800 },
  });

  it("records a check whose test stopped before the comparison", async () => {
    const { prepare, handlers } = register();
    await (handlers["before:run"] as () => Promise<void>)();
    await prepare(target);
    const { checks, summary } = await runChecks(handlers);
    expect(summary).toMatchObject({ total: 1, passed: 0, error: 1 });
    expect(checks[0]).toMatchObject({
      id: "home--home--page--hero",
      name: "hero",
      message: "The check could not run: the test stopped before its screenshot was compared",
    });
  });

  it("records invalid rules and unreadable screenshots", async () => {
    const { prepare, check, handlers } = register();
    await (handlers["before:run"] as () => Promise<void>)();
    const options = { regions: [{ type: "nope" } as never] };
    await expect(prepare({ ...target, name: "rules", options })).rejects.toThrow();
    const { id } = await prepare(target);
    await expect(check(payloadOf(id, join(root, "cypress/screenshots/missing.png")))).rejects.toThrow(
      /ENOENT/,
    );
    const { checks, summary } = await runChecks(handlers);
    expect(summary).toMatchObject({ total: 2, error: 2 });
    expect(checks.map((c) => c.id)).toEqual(["home--home--page--hero", "home--home--page--rules"]);
    expect(checks[0]?.message).not.toContain(root);
  });

  it("forgets the failed attempt when a retry is compared, and passes the unmatched selectors on", async () => {
    const { prepare, check, handlers } = register();
    await (handlers["before:run"] as () => Promise<void>)();
    await prepare(target);
    const { id } = await prepare({ ...target, retry: 1 });
    expect(await check({ ...payloadOf(id, await shot("retry")), retry: 1 })).toMatchObject({ pass: true });
    const { checks, summary } = await runChecks(handlers);
    expect(summary).toMatchObject({ total: 1, new: 1, error: 0 });
    expect(checks[0]?.warnings).toEqual([
      'Selector ".clock" (ignore region) matches no element: the rule was not applied',
    ]);
  });

  it("treats new baselines as failures on CI", async () => {
    let tasks: Record<string, (arg: unknown) => Promise<CypressCheckResult>> = {};
    const on = ((event: string, arg: unknown) => {
      if (event === "task") tasks = arg as typeof tasks;
    }) as Parameters<typeof eyeshinePlugin>[0];
    eyeshinePlugin(
      on,
      { projectRoot: root, screenshotsFolder: "cypress/screenshots" },
      { summary: false, env: { CI: "true", GITHUB_ACTIONS: "true" } },
    );
    const result = await tasks["eyeshine:check"]?.({
      ...target,
      id: "home--home--page--hero",
      index: 0,
      screenshotPath: await shot("ci"),
      dpr: 1,
      selectorRects: {},
      browser: "chrome",
      viewport: { width: 20, height: 10 },
    });
    expect(result?.pass).toBe(false);
  });

  it("refuses screenshots outside the screenshots folder", async () => {
    const { check } = register();
    const outside = join(root, "elsewhere.png");
    await writeFile(outside, encodePng(createImage(2, 2)));
    const base = {
      ...target,
      id: "x",
      index: 0,
      dpr: 1,
      selectorRects: {},
      browser: "chrome",
      viewport: { width: 2, height: 2 },
    };
    await expect(check({ ...base, screenshotPath: outside })).rejects.toThrow(/unexpected screenshot path/);
    await expect(
      check({ ...base, screenshotPath: join(root, "cypress/screenshots/../elsewhere.png") }),
    ).rejects.toThrow(/unexpected/);
    expect(existsSync(outside)).toBe(true);
  });
});
