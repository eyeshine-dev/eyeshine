---

title: Noms et étapes Gherkin
description: Noms automatiques, plusieurs navigateurs et l’étape déjà écrite.
source: 627ea14c6a17
---

Chaque vérification a un identifiant. Il donne son nom à sa baseline, à son fichier de régions et à sa ligne dans les rapports.

## Noms automatiques

Le nom est facultatif. Sans lui, eyeshine utilise celui du test :

```ts
// tests/menu.spec.ts, test "Price list"
await expect(page).toMatchVisual(); // menu--price-list
await expect(page).toMatchVisual(); // menu--price-list_2
await expect(page).toMatchVisual("cart"); // menu--price-list--cart
```

`cy.matchVisual()` fait la même chose dans Cypress.

- L’identifiant contient le nom du fichier, les titres et, si vous en donnez un, le nom de la vérification, sans majuscules, accents ni symboles.
- Quand un test a plusieurs vérifications sans nom, elles sont numérotées à partir de la deuxième. Il en va de même pour un nom répété.
- Un titre dans un autre alphabet devient un code court (`予約` → `5e92ec80`). Les rapports affichent toujours le titre.
- Un identifiant compte 120 caractères au maximum. Au-delà, il est coupé et se termine par un code.

### Quand donner un nom

Les numéros suivent l’ordre du test. Si vous insérez une vérification au milieu, les suivantes changent de numéro et sont comparées à la baseline d’un autre écran. Avec des noms, cela n’arrive pas : utilisez-les dans les tests qui ont plusieurs vérifications.

Si vous changez le titre d’un test, ses identifiants changent aussi. Renommez ses fichiers dans `eyeshine/baselines` et `eyeshine/regions`, sinon l’exécution suivante ne trouvera pas la baseline.

### Deux vérifications avec le même identifiant

Les dossiers et les symboles ne font pas partie de l’identifiant : deux tests peuvent donc avoir le même, comme `total (€)` et `total ($)`, ou deux fichiers `home.spec.ts` dans des dossiers différents. Ils partageraient une baseline ; la seconde vérification s’arrête donc avec une erreur qui nomme les deux tests. Donnez un nom à l’une des deux ou changez son titre.

## Plusieurs navigateurs ou tailles

Quand une vérification s’exécute dans plusieurs projets Playwright, chacun a son propre résultat : `menu--price-list.mobile` et `menu--price-list.desktop`. Leurs baselines sont dans des dossiers différents, un par navigateur et par taille, et le fichier de régions est le même pour tous.

Deux projets avec le même navigateur et la même taille partagent la baseline. S’ils montrent des choses différentes, par exemple avec un autre utilisateur, mettez le projet dans le nom : ``toMatchVisual(`home-${test.info().project.name}`)``.

## Étapes Gherkin

eyeshine fournit l’étape déjà écrite. Importez-la une seule fois, dans l’un de vos fichiers d’étapes :

```ts
// Playwright, avec playwright-bdd : e2e/steps/visual.ts
import "eyeshine/playwright/steps";
```

```ts
// Cypress, avec @badeball/cypress-cucumber-preprocessor : cypress/support/step_definitions/visual.ts
import "eyeshine/cypress/steps";
```

Utilisez-la ensuite autant de fois que vous voulez, avec ou sans nom :

```gherkin
Scenario: from the menu to a table
  Given I open the menu
  Then a screenshot is compared
  When I book a table
  Then a screenshot is compared
  And a screenshot is compared as "confirmation"
```

L’étape n’a pas d’options ; ce qui change à chaque exécution va donc ailleurs :

- dans la [configuration](README.md#configuration), avec `ignore` et `regions`, si c’est présent sur beaucoup de pages ;
- dans l’[éditeur de régions](docs/review.md#editing-regions), si c’est sur une seule.

Pour une autre langue ou d’autres options, écrivez votre propre étape :

```ts
import { expect } from "eyeshine/playwright";
import { createBdd } from "playwright-bdd";

const { Then } = createBdd();

Then("se compara una captura", async ({ page }) => {
  await expect(page).toMatchVisual({ fullPage: true });
});
```

Dans un `Scenario Outline`, mettez une colonne des exemples dans le titre (`page of <name>`) pour que chaque exemple ait son propre nom. Cypress ajoute aussi le numéro de l’exemple : les identifiants n’y sont donc pas les mêmes que dans Playwright.

## Une vérification à la fin de chaque test

Dans Playwright, sans Gherkin :

```ts
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) await expect(page).toMatchVisual();
});
```

Dans Cypress, appelez plutôt `cy.matchVisual()` à la fin de chaque test : quand un `afterEach` échoue, Cypress saute les autres tests du fichier.
