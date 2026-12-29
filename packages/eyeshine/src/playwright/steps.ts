// Ready-made Gherkin steps for playwright-bdd. Import this module from one of your step files:
//
//   import "eyeshine/playwright/steps";
//
//   Then a screenshot is compared
//   Then a screenshot is compared as "cart"
//
// Without a name, the screenshots of a scenario are named after it and numbered.
import { createBdd } from "playwright-bdd";
import { expect } from "./index";

const { Then } = createBdd();

Then("a screenshot is compared", async ({ page }) => {
  await expect(page).toMatchVisual();
});

Then("a screenshot is compared as {string}", async ({ page }, name: string) => {
  await expect(page).toMatchVisual(name);
});
