import { expect } from "eyeshine/playwright";
import { open, rules } from "../support";
import { Given, Then } from "./fixtures";

Given("I open the menu page", async ({ page }) => {
  await open(page, "/menu.html");
});

Then("I compare the menu page visually", async ({ page }) => {
  await expect(page).toMatchVisual("page");
});

Then("I compare the menu header visually", async ({ page }) => {
  await expect(page.locator("header")).toMatchVisual("header", {
    regions: [rules.headerClock],
  });
});
