// Shared helpers of the Playwright demo suite.
import type { Page } from "@playwright/test";
import type { RegionRuleInput } from "eyeshine";
import ruleFile from "../rules.json" with { type: "json" };

/**
 * The demo freezes time and the promotion so every run is reproducible. Baselines were captured "in the morning"
 * (`pnpm e2e:baselines` sets DEMO_CLOCK and DEMO_PROMO); normal runs happen "the next afternoon" with another
 * promotion, which gives the AI rules real, deterministic differences to judge.
 */
export const DEMO_CLOCK = process.env.DEMO_CLOCK ?? "2026-12-15T17:45:12+01:00";
export const DEMO_PROMO = process.env.DEMO_PROMO ?? "2";

/** Opens a demo page with a frozen clock and a fixed promotion, and waits until its scripts ran. */
export async function open(page: Page, path: string): Promise<void> {
  await page.clock.setFixedTime(new Date(DEMO_CLOCK));
  await page.goto(`${path}?promo=${DEMO_PROMO}`);
  await page.locator('html[data-ready="true"]').waitFor({ state: "attached" });
}

/**
 * Region rules of the demo (e2e/rules.json):
 * - AI rules for content that legitimately changes (clock, promotion, booking date);
 * - the floating booking button may move a little: `padding` covers its shadow, `maxDiffRatio` tolerates the page
 *   content behind it (on the home page it floats over a card), which does not move with the button;
 * - the header clock is tolerated.
 * The clock and the date are ignored, and the booking button may move, in every check of the project
 * (eyeshine.config.ts): a rule of a step for the same element replaces that one.
 */
export const rules = ruleFile as unknown as Record<
  "clock" | "promotion" | "date" | "bookingButton" | "headerClock",
  RegionRuleInput
>;
