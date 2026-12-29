Feature: home

  Scenario: whole page with AI rules for the clock and the promotion
    Given I open the home page
    Then I compare the whole home page visually

  Scenario: a resident's card
    Given I open the home page
    Then I compare Milo's resident card visually
