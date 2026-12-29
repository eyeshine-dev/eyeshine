---

title: Cypress
description: La commande et le plugin Cypress.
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

- `cy.matchVisual(name?, options?)` fonctionne sur la page ou sur l’élément courant. Options : `regions`, `ignore`, `fullPage`, `threshold`, `maxDiffRatio`, `timeout`, les mêmes que pour `toMatchVisual` de Playwright.
- Baselines : celles qui manquent sont créées ; `EYESHINE_UPDATE=all|changed|none` (dans l’environnement ou dans `expose`) contrôle les mises à jour.
- Le plugin ouvre et clôt l’exécution (`before:run` / `after:run`, seulement avec `cypress run`) et donne à la fenêtre du navigateur une taille supérieure à celle du viewport (`browserWindow: false` si vous enregistrez vous-même `before:browser:launch`).
- Utilisez Chrome (`--browser chrome`) : Electron est obsolète comme navigateur de test dans Cypress 16.
- Dans ce dépôt, le binaire de Cypress n’est pas téléchargé à l’installation (`allowBuilds: { cypress: false }`) ; lancez `pnpm exec cypress install` une fois.

## Avec Cucumber

La démo Whisker Café partage `e2e/features/*.feature` avec Playwright. Les définitions d’étapes de Cypress se trouvent dans `e2e/cypress/steps` ; celles de Playwright, dans `e2e/playwright/steps`. Les noms des fonctionnalités et des scénarios reprennent volontairement ceux des suites précédentes, pour que les identifiants des vérifications visuelles restent stables.

L’étape `a screenshot is compared` est fournie avec eyeshine : [Noms et étapes Gherkin](docs/names.md#gherkin-steps).

Configurez ensemble les fichiers `.feature`, le préprocesseur Cucumber et eyeshine. Démarrez l’application sur `baseUrl` avant de lancer Cypress :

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
      // Cypress 16.5 combine les tables de tâches. Les rapports de Cucumber sont omis : l’exécution appartient à eyeshine.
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

> **Limite de Scenario Outline :** Playwright BDD et Cypress génèrent aujourd’hui des chemins de titre différents pour les exemples d’un plan de scénario ; les identifiants de leurs vérifications visuelles ne correspondent donc pas. La démo utilise de simples blocs `Scenario`. Avant d’ajouter des plans, uniformisez les titres générés dans les deux adaptateurs ou gardez des attentes propres à chaque runner.
