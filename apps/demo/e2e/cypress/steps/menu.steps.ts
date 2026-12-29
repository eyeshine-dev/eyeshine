import { Given, Then } from "@badeball/cypress-cucumber-preprocessor";
import { open, rules } from "../support/demo";

Given("I open the menu page", () => {
  open("/menu.html");
});

Then("I compare the menu page visually", () => {
  cy.matchVisual("page");
});

Then("I compare the menu header visually", () => {
  cy.get("header").matchVisual("header", { regions: [rules.headerClock] });
});
