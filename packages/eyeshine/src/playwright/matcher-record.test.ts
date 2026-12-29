// What toMatchVisual records and annotates, with a fake page: the real browsers are covered by the demo suites.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckResult } from "../core/schema/manifest";
import { createImage, encodePng } from "../engine/image";

const info = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@playwright/test", () => ({ test: { info: () => info.current } }));

import { type MatchVisualOptions, toMatchVisual } from "./matcher";

let root: string;
let annotations: Array<{ type: string; description?: string }>;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "eyeshine-matcher-"));
  await writeFile(
    join(root, "eyeshine.config.json"),
    // missingBaseline: the default depends on running on CI.
    JSON.stringify({ missingBaseline: "write", stabilize: { animations: "allow", waitForFonts: false } }),
  );
  annotations = [];
  info.current = {
    title: "hero",
    titlePath: ["e2e/home.spec.ts", "hero"],
    file: join(root, "e2e/home.spec.ts"),
    project: { name: "" },
    retry: 0,
    testId: root,
    config: { configFile: join(root, "playwright.config.ts"), updateSnapshots: "missing" },
    attach: async () => undefined,
    annotations,
  };
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function fakePage(screenshot: () => Promise<Buffer>, unmatched: string[] = []): Page {
  return {
    goto: () => undefined,
    context: () => ({ browser: () => null }),
    evaluate: vi.fn().mockResolvedValueOnce({ rects: {}, unmatched }).mockResolvedValue(1),
    viewportSize: () => ({ width: 40, height: 30 }),
    screenshot,
  } as unknown as Page;
}
const match = (page: Page, options: MatchVisualOptions = {}) =>
  toMatchVisual.call({ isNot: false }, page, "page", options);
const recorded = async () =>
  JSON.parse(
    await readFile(join(root, ".eyeshine/current/checks/home--hero--page.json"), "utf8"),
  ) as CheckResult;

describe("toMatchVisual", () => {
  it("records a capture that fails and rethrows its error", async () => {
    const page = fakePage(async () => {
      throw new Error("page.screenshot: Target page has been closed\nCall log: …");
    });
    await expect(match(page)).rejects.toThrow(/Call log/);
    expect(await recorded()).toMatchObject({
      status: "error",
      message: "The check could not run: page.screenshot: Target page has been closed",
      test: { file: "e2e/home.spec.ts" },
    });
  });

  it("records invalid region rules", async () => {
    const page = fakePage(async () => Buffer.from([]));
    await expect(match(page, { regions: [{ type: "ignore" }] })).rejects.toThrow();
    expect(await recorded()).toMatchObject({
      status: "error",
      message: expect.stringContaining("A region needs exactly one target"),
    });
  });

  it("annotates the test with the selectors that match nothing", async () => {
    const page = fakePage(async () => Buffer.from(encodePng(createImage(40, 30))), [".typo"]);
    expect((await match(page, { ignore: [".typo"] })).pass).toBe(true);
    const warning = 'Selector ".typo" (ignore region) matches no element: the rule was not applied';
    expect((await recorded()).warnings).toEqual([warning]);
    expect(annotations).toContainEqual({ type: "eyeshine:warning", description: warning });
  });
});
