// Playwright test instance used by generated BDD specs and step definitions.
import { mergeTests } from "@playwright/test";
import { test as testWithEyeshine } from "eyeshine/playwright";
import { createBdd, test as testWithBdd } from "playwright-bdd";

export const test = mergeTests(testWithBdd, testWithEyeshine);
export const { Given, When, Then } = createBdd(test);
