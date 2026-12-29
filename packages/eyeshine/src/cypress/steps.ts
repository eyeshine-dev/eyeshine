// Ready-made Gherkin steps for @badeball/cypress-cucumber-preprocessor. Import this module from one of your step
// definition files (not from the support file, where steps cannot be defined):
//
//   import "eyeshine/cypress/steps";
//
//   Then a screenshot is compared
//   Then a screenshot is compared as "cart"
//
// Without a name, the screenshots of a scenario are named after it and numbered.
import { Then } from "@badeball/cypress-cucumber-preprocessor";

Then("a screenshot is compared", () => {
  cy.matchVisual();
});

Then("a screenshot is compared as {string}", (name: string) => {
  cy.matchVisual(name);
});
