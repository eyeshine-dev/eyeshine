// Shared helpers of the Cypress suite (see e2e/playwright/support.ts for the Playwright twin).
import type { RegionRuleInput } from "eyeshine";
import ruleFile from "../../rules.json";

const DEMO_CLOCK: string = Cypress.expose("DEMO_CLOCK") ?? "2026-12-15T17:45:12+01:00";
const DEMO_PROMO: string = Cypress.expose("DEMO_PROMO") ?? "2";

/** Opens a demo page with a frozen clock and a fixed promotion, and waits until its scripts ran. */
export function open(path: string): void {
  cy.clock(new Date(DEMO_CLOCK).getTime(), ["Date"]);
  cy.visit(`${path}?promo=${DEMO_PROMO}`);
  cy.get('html[data-ready="true"]');
}

/** Region rules of the demo (e2e/rules.json, shared with the Playwright suite). */
export const rules = ruleFile as unknown as Record<
  "clock" | "promotion" | "date" | "bookingButton" | "headerClock",
  RegionRuleInput
>;
