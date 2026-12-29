import { expect } from "eyeshine/playwright";
import { open, rules } from "../support";
import { Given, Then, When } from "./fixtures";

Given("I open the booking page", async ({ page }) => {
  await open(page, "/book.html");
});

When("I book a table as {string}", async ({ page }, name: string) => {
  await page.getByTestId("name").fill(name);
  await page.getByRole("button", { name: /book/i }).click();
});

Then("I compare the booking form visually", async ({ page }) => {
  await expect(page.getByTestId("booking-form")).toMatchVisual("form", {
    regions: [rules.date],
  });
});

Then("I compare the booking confirmation visually", async ({ page }) => {
  await expect(page.getByTestId("confirmation")).toBeVisible();
  await expect(page.getByTestId("confirmation")).toMatchVisual("confirmation");
});
