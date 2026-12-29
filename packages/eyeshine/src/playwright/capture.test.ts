import type { Locator, Page } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";
import { resolveConfig } from "../core/schema/config";
import { capture } from "./capture";

const stabilize = resolveConfig({ stabilize: { animations: "allow", waitForFonts: false } }).stabilize;

function harness() {
  const hideHighlight = vi.fn().mockResolvedValue(undefined);
  const screenshot = vi.fn().mockResolvedValue(Buffer.from([1]));
  const evaluate = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce(1);
  const page = {
    goto: vi.fn(),
    context: () => ({
      browser: () => ({ browserType: () => ({ name: () => "chromium" }) }),
    }),
    evaluate,
    viewportSize: () => ({ width: 1280, height: 800 }),
    hideHighlight,
  } as unknown as Page;
  const locator = {
    page: () => page,
    boundingBox: vi.fn().mockResolvedValue({ x: 0, y: 0, width: 100, height: 100 }),
    scrollIntoViewIfNeeded: vi.fn().mockResolvedValue(undefined),
    screenshot,
  } as unknown as Locator;
  return { page, locator, hideHighlight, screenshot };
}

describe("capture", () => {
  it("hides debugger highlights before taking a screenshot", async () => {
    const { locator, hideHighlight, screenshot } = harness();

    await capture(locator, { stabilize, selectors: [] });

    expect(hideHighlight).toHaveBeenCalledTimes(1);
    expect(hideHighlight.mock.invocationCallOrder[0]).toBeLessThan(screenshot.mock.invocationCallOrder[0]!);
  });

  it("captures on Playwright versions without hideHighlight", async () => {
    const { page, locator, screenshot } = harness();
    delete (page as unknown as { hideHighlight?: () => Promise<void> }).hideHighlight;

    await expect(capture(locator, { stabilize, selectors: [] })).resolves.toBeDefined();
    expect(screenshot).toHaveBeenCalledTimes(1);
  });
});
