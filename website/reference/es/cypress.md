---

title: Cypress
description: El comando y el plugin de Cypress.
source: 5369be802abb
---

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

- `cy.matchVisual(name?, options?)` funciona sobre la página o sobre el elemento actual. Opciones: `regions`, `ignore`, `fullPage`, `threshold`, `maxDiffRatio`, `timeout`; las mismas que en `toMatchVisual` de Playwright.
- Baselines: las que faltan se crean; `EYESHINE_UPDATE=all|changed|none` (en el entorno o en `expose`) controla las actualizaciones.
- El plugin inicia y cierra la ejecución (`before:run` / `after:run`, solo con `cypress run`) y da a la ventana del navegador un tamaño mayor que el del viewport (`browserWindow: false` si registras tú mismo `before:browser:launch`).
- Usa Chrome (`--browser chrome`): Electron está obsoleto como navegador de tests en Cypress 16.
- En este repositorio, el ejecutable de Cypress no se descarga al instalar (`allowBuilds: { cypress: false }`); ejecuta `pnpm exec cypress install` una vez.

## Con Cucumber

La demo Whisker Café comparte `e2e/features/*.feature` con Playwright. Las definiciones de pasos de Cypress están en `e2e/cypress/steps`; las de Playwright, en `e2e/playwright/steps`. Los nombres de las funcionalidades y de los escenarios coinciden a propósito con los de las suites anteriores, para que no cambien los identificadores de las comprobaciones visuales.

El step `a screenshot is compared` viene con eyeshine: [Nombres y steps de Gherkin](docs/names.md#gherkin-steps).

Configura juntos los `.feature`, el preprocesador de Cucumber y eyeshine. Arranca la aplicación en `baseUrl` antes de ejecutar Cypress:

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
      // Cypress 16.5 combina los mapas de tareas. Se omiten los informes de Cucumber porque la ejecución es de eyeshine.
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

> **Limitación de Scenario Outline:** Playwright BDD y Cypress generan hoy rutas de título distintas para los ejemplos de un esquema, así que los identificadores de sus comprobaciones visuales no coinciden. La demo usa bloques `Scenario` normales. Antes de añadir esquemas, unifica los títulos generados en los dos adaptadores o mantén expectativas distintas para cada runner.
