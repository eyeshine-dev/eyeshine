import { describe, expect, it } from "vitest";
import {
  MORNING,
  parseArgs,
  SMOKE_VARIANTS,
  smokeCommand,
  smokeExpectations,
  statusProblems,
} from "./browser-smoke.mjs";

const USAGE = "Usage: browser-smoke.mjs --runner=playwright|cypress --browser=<name> [--keep]";

const regressions = {
  default: "passed",
  variants: {
    calm: { description: "", expect: {} },
    shift: {
      description: "",
      expect: { "home--page": "ai-rejected", "menu--page": ["failed", "ai-rejected"] },
    },
    soft: { description: "", expect: { "home--page": ["passed", "ai-rescued"], "book--form": "ai-rescued" } },
  },
};

describe("parseArgs", () => {
  it("reads the runner, the browser and --keep", () => {
    expect(parseArgs(["--browser=firefox"])).toEqual({
      runner: "playwright",
      browser: "firefox",
      keep: false,
    });
    expect(parseArgs(["--runner=cypress", "--browser=electron", "--keep"])).toEqual({
      runner: "cypress",
      browser: "electron",
      keep: true,
    });
  });

  it("refuses incomplete or unknown arguments", () => {
    for (const argv of [
      [],
      ["--browser="],
      ["--runner=selenium", "--browser=x"],
      ["--browser=x", "--fast"],
      ["x"],
    ]) {
      expect(() => parseArgs(argv)).toThrow(USAGE);
    }
  });
});

describe("smokeExpectations", () => {
  it("lists the checks that cannot pass without the AI", () => {
    expect(smokeExpectations(regressions, undefined, "calm")).toEqual({});
    expect(smokeExpectations(regressions, undefined, "shift")).toEqual({
      "home--page": "failed",
      "menu--page": "failed",
    });
    expect(Object.keys(smokeExpectations(regressions, undefined, "shift"))).toEqual([
      "home--page",
      "menu--page",
    ]);
    expect(smokeExpectations(regressions, undefined, "soft")).toEqual({ "book--form": "failed" });
  });

  it("applies the runner's overrides", () => {
    const overrides = { variants: { shift: { expect: { "menu--page": "passed", "zz--extra": "failed" } } } };
    expect(smokeExpectations(regressions, overrides, "shift")).toEqual({
      "home--page": "failed",
      "zz--extra": "failed",
    });
    expect(smokeExpectations(regressions, { variants: {} }, "calm")).toEqual({});
  });

  it("refuses unknown variants", () => {
    expect(() => smokeExpectations(regressions, undefined, "nope")).toThrow("Unknown variant: nope");
  });
});

describe("statusProblems", () => {
  it("reports unexpected statuses and missing checks", () => {
    expect(statusProblems({}, [{ id: "a", status: "passed" }])).toEqual([]);
    expect(
      statusProblems({ "z--listed": "failed", "b--page": "failed" }, [
        { id: "a--page", status: "failed" },
        { id: "b--page", status: "failed" },
        { id: "c--page", status: "passed" },
      ]),
    ).toEqual(["a--page: failed (expected passed)", "z--listed: missing (expected failed)"]);
    expect(statusProblems({ "b--page": "failed" }, [{ id: "b--page", status: "passed" }])).toEqual([
      "b--page: passed (expected failed)",
    ]);
  });
});

describe("smokeCommand", () => {
  it("builds the Playwright runs", () => {
    expect(smokeCommand("playwright", "webkit", "baselines")).toEqual({
      args: [
        "exec",
        "playwright",
        "test",
        "--project",
        "webkit",
        "--reporter=null,eyeshine/playwright/reporter",
        "--update-snapshots=all",
      ],
      env: { ...MORNING, DEMO_BROWSERS: "webkit", EYESHINE_UPDATE: "all" },
    });
    const run = smokeCommand("playwright", "firefox", "run");
    expect(run.args.at(-1)).toBe("--update-snapshots=none");
    expect(run.env.EYESHINE_UPDATE).toBe("none");
  });

  it("builds the Cypress runs", () => {
    expect(smokeCommand("cypress", "electron", "run")).toEqual({
      args: ["exec", "cypress", "run", "--browser", "electron"],
      env: { ...MORNING, TZ: "Europe/Madrid", LANG: "en_GB.UTF-8", EYESHINE_UPDATE: "none" },
    });
    expect(smokeCommand("cypress", "firefox", "baselines").env.EYESHINE_UPDATE).toBe("all");
    expect(() => smokeCommand("selenium", "x", "run")).toThrow("Unknown runner: selenium");
  });

  it("uses the baseline morning and AI-free variants", () => {
    expect(MORNING).toEqual({ DEMO_AI: "off", DEMO_CLOCK: "2026-12-14T09:30:00+01:00", DEMO_PROMO: "0" });
    expect(SMOKE_VARIANTS).toEqual(["fab-shift", "fab-far", "layout-shift"]);
  });
});
