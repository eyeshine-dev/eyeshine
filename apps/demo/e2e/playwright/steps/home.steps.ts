import { expect } from "eyeshine/playwright";
import { open, rules } from "../support";
import { Given, Then } from "./fixtures";

Given("I open the home page", async ({ page }) => {
  await open(page, "/");
});

Then("I compare the whole home page visually", async ({ page }) => {
  await expect(page).toMatchVisual("page", {
    fullPage: true,
    regions: [rules.clock, rules.promotion, rules.bookingButton],
  });
});

Then("I compare Milo's resident card visually", async ({ page }) => {
  await expect(page.getByTestId("cat-milo")).toMatchVisual("milo");
});
