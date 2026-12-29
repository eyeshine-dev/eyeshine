Feature: menu

  Scenario: menu page
    Given I open the menu page
    Then I compare the menu page visually

  Scenario: header with a tolerant clock
    Given I open the menu page
    Then I compare the menu header visually
