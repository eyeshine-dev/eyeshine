Feature: visit

  # The ready-made step of eyeshine: no step to write, and names and numbers that it works out from the scenario.
  Scenario: from the menu to a table
    Given I open the menu page
    Then a screenshot is compared
    When I open the booking page
    And I book a table as "Ada"
    Then a screenshot is compared
