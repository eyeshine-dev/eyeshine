# Cypress

```ts
// cypress.config.ts
import { defineConfig } from "cypress";
import { eyeshinePlugin } from "eyeshine/cypress/plugin";

export default defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      eyeshinePlugin(on, config);
      return config;
    },
  },
});
```

```ts
// cypress/support/e2e.ts
import "eyeshine/cypress";
```

```ts
// cypress/e2e/home.cy.ts
it("home page", () => {
  cy.visit("/");
  cy.matchVisual("page", { fullPage: true, ignore: ["[data-testid=ad]"] });
  cy.get("[data-testid=cart]").matchVisual("cart", {
    regions: [{ type: "ai", selector: ".total", prompt: "A price in euros; any amount is fine." }],
  });
});
```

- `cy.matchVisual(name?, options?)` works on the page or on the subject element. Options: `regions`, `ignore`,
  `fullPage`, `threshold`, `maxDiffRatio`, `timeout` — the same as Playwright's `toMatchVisual`.
- Baselines: missing ones are created; `EYESHINE_UPDATE=all|changed|none` (environment or `expose`) controls updates.
- The plugin starts and finalises the run (`before:run` / `after:run`, `cypress run` only) and sizes the browser
  window above the viewport (`browserWindow: false` if you register `before:browser:launch` yourself).
- Use Chrome (`--browser chrome`): Electron is deprecated as a test browser in Cypress 16.
- The Cypress binary is not downloaded on install in this repository (`allowBuilds: { cypress: false }`); run
  `pnpm exec cypress install` once.

## With Cucumber

The Whisker Café demo shares `e2e/features/*.feature` with Playwright. Cypress step definitions live in
`e2e/cypress/steps`; Playwright step definitions live in `e2e/playwright/steps`. The feature and scenario names
intentionally match the previous suites so visual check IDs remain stable.

The step `a screenshot is compared` comes with eyeshine: [Names and Gherkin steps](names.md#gherkin-steps).

Configure the `.feature` specs, the Cucumber preprocessor and Eyeshine together. Start the application at `baseUrl`
before running Cypress:

```ts
// apps/demo/cypress.config.ts
import { addCucumberPreprocessorPlugin } from "@badeball/cypress-cucumber-preprocessor";
import { createEsbuildPlugin } from "@badeball/cypress-cucumber-preprocessor/esbuild";
import createBundler from "@bahmutov/cypress-esbuild-preprocessor";
import { defineConfig } from "cypress";
import { eyeshinePlugin } from "eyeshine/cypress/plugin";

export default defineConfig({
  e2e: {
    baseUrl: "http://127.0.0.1:4174",
    specPattern: "e2e/features/**/*.feature",
    supportFile: "e2e/cypress/support/e2e.ts",
    expose: { stepDefinitions: "e2e/cypress/steps/**/*.ts" },
    async setupNodeEvents(on, config) {
      // Cypress 16.5 combines task maps. Omit Cucumber's reporting lifecycle because Eyeshine owns the run.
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
```

```ts
// e2e/cypress/support/e2e.ts
import "eyeshine/cypress";
```

```ts
// e2e/cypress/steps/home.steps.ts
import { Given, Then } from "@badeball/cypress-cucumber-preprocessor";

Given("I open the home page", () => {
  cy.visit("/");
});

Then("I compare the home page visually", () => {
  cy.matchVisual("page", { fullPage: true, ignore: ["[data-testid=ad]"] });
});
```

> **Scenario Outline limitation:** Playwright BDD and Cypress currently generate different title paths for outlined
> examples, so their visual check IDs do not match. The demo uses plain `Scenario` blocks. Before adding outlines,
> normalize the generated titles in both adapters or keep runner-specific expectations.
