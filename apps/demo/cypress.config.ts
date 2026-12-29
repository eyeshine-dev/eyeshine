// Cypress suite of the demo: the same Gherkin features as Playwright (same titles, so the same check ids and
// expectations). The demo server runs inside the Cypress node process; DEMO_VARIANT selects a regression variant.

import { addCucumberPreprocessorPlugin } from "@badeball/cypress-cucumber-preprocessor";
import { createEsbuildPlugin } from "@badeball/cypress-cucumber-preprocessor/esbuild";
import createBundler from "@bahmutov/cypress-esbuild-preprocessor";
import { defineConfig } from "cypress";
import { eyeshinePlugin } from "eyeshine/cypress/plugin";
import { createDemoServer } from "./server.mjs";

const port = Number(process.env.DEMO_PORT ?? 4174);
const env: Record<string, string> = {
  stepDefinitions: "e2e/cypress/steps/**/*.ts",
};
for (const key of ["DEMO_CLOCK", "DEMO_PROMO"]) {
  const value = process.env[key];
  if (value !== undefined) env[key] = value;
}

export default defineConfig({
  e2e: {
    baseUrl: `http://127.0.0.1:${port}`,
    specPattern: "e2e/features/**/*.feature",
    supportFile: "e2e/cypress/support/e2e.ts",
    viewportWidth: 1280,
    viewportHeight: 800,
    video: false,
    screenshotOnRunFailure: false,
    expose: env,
    async setupNodeEvents(on, config) {
      const server = createDemoServer({
        root: new URL("./site", import.meta.url).pathname,
        variant: process.env.DEMO_VARIANT ?? "",
      });
      await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));

      // Cypress 16.5 combines task maps. Omit Cucumber's reporting lifecycle because this demo uses Eyeshine's.
      await addCucumberPreprocessorPlugin(on, config, {
        omitBeforeRunHandler: true,
        omitAfterRunHandler: true,
        omitBeforeSpecHandler: true,
        omitAfterSpecHandler: true,
        omitAfterScreenshotHandler: true,
      });
      eyeshinePlugin(on, config);
      on("file:preprocessor", createBundler({ plugins: [createEsbuildPlugin(config)] }));
      return config;
    },
  },
});
