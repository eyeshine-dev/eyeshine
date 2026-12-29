# Names and Gherkin steps

Every check has an id. It names its baseline, its regions file and its line in the reports.

## Automatic names

The name is optional. Without it, eyeshine uses the test:

```ts
// tests/menu.spec.ts, test "Price list"
await expect(page).toMatchVisual(); // menu--price-list
await expect(page).toMatchVisual(); // menu--price-list_2
await expect(page).toMatchVisual("cart"); // menu--price-list--cart
```

`cy.matchVisual()` does the same in Cypress.

- The id has the name of the file, the titles and, if you give it, the name of the check, without capitals, accents or
  symbols.
- When a test has several checks without a name, they are numbered from the second one. The same happens with a repeated
  name.
- A title in another alphabet becomes a short code (`予約` → `5e92ec80`). The reports always show the title.
- An id has 120 characters at most. A longer one is cut and ends with a code.

### When to give a name

Numbers follow the order of the test. If you insert a check in the middle, the next ones change number and are compared
with the baseline of another screen. With names this does not happen: use them in tests with several checks.

If you change the title of a test, its ids change too. Rename its files in `eyeshine/baselines` and `eyeshine/regions`,
or the next run will find no baseline.

### Two checks with the same id

Folders and symbols are not part of the id, so two tests can end with the same one: `total (€)` and `total ($)`, or two
`home.spec.ts` files in different folders. They would share a baseline, so the second one stops with an error that names
both tests. Give one of them a name, or change its title.

## Several browsers or sizes

When a check runs in several Playwright projects, each one has its own result: `menu--price-list.mobile` and
`menu--price-list.desktop`. Their baselines are in different folders, one per browser and size, and the regions file is
the same for all.

Two projects with the same browser and the same size share the baseline. If they show different things, such as another
user, put the project in the name: ``toMatchVisual(`home-${test.info().project.name}`)``.

## Gherkin steps

eyeshine comes with the step already written. Import it once, in one of your step files:

```ts
// Playwright, with playwright-bdd: e2e/steps/visual.ts
import "eyeshine/playwright/steps";
```

```ts
// Cypress, with @badeball/cypress-cucumber-preprocessor: cypress/support/step_definitions/visual.ts
import "eyeshine/cypress/steps";
```

And use it as often as you want, with or without a name:

```gherkin
Scenario: from the menu to a table
  Given I open the menu
  Then a screenshot is compared
  When I book a table
  Then a screenshot is compared
  And a screenshot is compared as "confirmation"
```

The step has no options, so what changes on every run goes somewhere else:

- in the [configuration](../README.md#configuration), with `ignore` and `regions`, when it is on many pages;
- in the [region editor](review.md#editing-regions), when it is on one.

For another language or other options, write your own step:

```ts
import { expect } from "eyeshine/playwright";
import { createBdd } from "playwright-bdd";

const { Then } = createBdd();

Then("se compara una captura", async ({ page }) => {
  await expect(page).toMatchVisual({ fullPage: true });
});
```

In a `Scenario Outline`, put a column of the examples in the title (`page of <name>`), so that each example has its own
name. Cypress also adds the number of the example, so there the ids are not the same as in Playwright.

## A check at the end of every test

In Playwright, without Gherkin:

```ts
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) await expect(page).toMatchVisual();
});
```

In Cypress, call `cy.matchVisual()` at the end of each test instead: when an `afterEach` fails, Cypress skips the other
tests of the file.
