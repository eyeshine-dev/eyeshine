import { expect, test } from "eyeshine/playwright";

test("price list", async ({ page }, { config }) => {
  await page.goto(`file://${config.rootDir}/index.html`);
  await expect(page).toMatchVisual("page");
});
