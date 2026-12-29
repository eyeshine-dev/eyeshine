import { Given, Then, When } from "@badeball/cypress-cucumber-preprocessor";
import { open, rules } from "../support/demo";

Given("I open the booking page", () => {
  open("/book.html");
});

When("I book a table as {string}", (name: string) => {
  cy.get("[data-testid=name]").type(name);
  cy.contains("button", /book/i).click();
});

Then("I compare the booking form visually", () => {
  cy.get("[data-testid=booking-form]").matchVisual("form", { regions: [rules.date] });
});

Then("I compare the booking confirmation visually", () => {
  cy.get("[data-testid=confirmation]").should("be.visible").matchVisual("confirmation");
});
