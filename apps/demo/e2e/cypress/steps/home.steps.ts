import { Given, Then } from "@badeball/cypress-cucumber-preprocessor";
import { open, rules } from "../support/demo";

Given("I open the home page", () => {
  open("/");
});

Then("I compare the whole home page visually", () => {
  cy.matchVisual("page", {
    fullPage: true,
    regions: [rules.clock, rules.promotion, rules.bookingButton],
  });
});

Then("I compare Milo's resident card visually", () => {
  cy.get("[data-testid=cat-milo]").matchVisual("milo");
});
