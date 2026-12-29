---

title: Nombres y steps de Gherkin
description: Nombres automáticos, varios navegadores y el step que ya viene hecho.
source: 627ea14c6a17
---

Cada comprobación tiene un identificador. Da nombre a su baseline, a su archivo de regiones y a su línea en los informes.

## Nombres automáticos

El nombre es opcional. Si no lo pones, eyeshine usa el del test:

```ts
// tests/menu.spec.ts, test "Price list"
await expect(page).toMatchVisual(); // menu--price-list
await expect(page).toMatchVisual(); // menu--price-list_2
await expect(page).toMatchVisual("cart"); // menu--price-list--cart
```

`cy.matchVisual()` hace lo mismo en Cypress.

- El identificador lleva el nombre del archivo, los títulos y, si lo pones, el nombre de la comprobación, sin mayúsculas, acentos ni símbolos.
- Si un test tiene varias comprobaciones sin nombre, se numeran a partir de la segunda. Con un nombre repetido pasa lo mismo.
- Un título en otro alfabeto se convierte en un código corto (`予約` → `5e92ec80`). Los informes enseñan siempre el título.
- Un identificador tiene 120 caracteres como mucho. Si es más largo, se corta y termina en un código.

### Cuándo poner un nombre

Los números siguen el orden del test. Si insertas una comprobación en medio, las siguientes cambian de número y se comparan con la baseline de otra pantalla. Con nombres no ocurre: úsalos en los tests con varias comprobaciones.

Si cambias el título de un test, cambian también sus identificadores. Renombra sus archivos en `eyeshine/baselines` y `eyeshine/regions`, o la siguiente ejecución no encontrará la baseline.

### Dos comprobaciones con el mismo identificador

Las carpetas y los símbolos no forman parte del identificador, así que dos tests pueden acabar con el mismo: `total (€)` y `total ($)`, o dos archivos `home.spec.ts` en carpetas distintas. Compartirían la baseline, así que la segunda se detiene con un error que nombra los dos tests. Pon un nombre a una de ellas o cambia su título.

## Varios navegadores o tamaños

Cuando una comprobación se ejecuta en varios proyectos de Playwright, cada uno tiene su propio resultado: `menu--price-list.mobile` y `menu--price-list.desktop`. Sus baselines están en carpetas distintas, una por navegador y tamaño, y el archivo de regiones es el mismo para todos.

Dos proyectos con el mismo navegador y el mismo tamaño comparten la baseline. Si enseñan cosas distintas, por ejemplo con otro usuario, pon el proyecto en el nombre: ``toMatchVisual(`home-${test.info().project.name}`)``.

## Steps de Gherkin

eyeshine trae el step ya escrito. Impórtalo una sola vez, en uno de tus archivos de steps:

```ts
// Playwright, con playwright-bdd: e2e/steps/visual.ts
import "eyeshine/playwright/steps";
```

```ts
// Cypress, con @badeball/cypress-cucumber-preprocessor: cypress/support/step_definitions/visual.ts
import "eyeshine/cypress/steps";
```

Y úsalo cuantas veces quieras, con nombre o sin él:

```gherkin
Scenario: from the menu to a table
  Given I open the menu
  Then a screenshot is compared
  When I book a table
  Then a screenshot is compared
  And a screenshot is compared as "confirmation"
```

El step no tiene opciones, así que lo que cambia en cada ejecución va en otro sitio:

- en la [configuración](README.md#configuration), con `ignore` y `regions`, si está en muchas páginas;
- en el [editor de regiones](docs/review.md#editing-regions), si está en una sola.

Para usar otro idioma u otras opciones, escribe tu propio step:

```ts
import { expect } from "eyeshine/playwright";
import { createBdd } from "playwright-bdd";

const { Then } = createBdd();

Then("se compara una captura", async ({ page }) => {
  await expect(page).toMatchVisual({ fullPage: true });
});
```

En un `Scenario Outline`, pon una columna de los ejemplos en el título (`page of <name>`) para que cada ejemplo tenga su propio nombre. Cypress añade además el número del ejemplo, así que ahí los identificadores no son los mismos que en Playwright.

## Una comprobación al final de cada test

En Playwright, sin Gherkin:

```ts
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) await expect(page).toMatchVisual();
});
```

En Cypress, llama a `cy.matchVisual()` al final de cada test: cuando falla un `afterEach`, Cypress se salta los demás tests del archivo.
