Feature: booking

  Scenario: booking form
    Given I open the booking page
    Then I compare the booking form visually

  Scenario: confirmation after booking
    Given I open the booking page
    When I book a table as "Ada"
    Then I compare the booking confirmation visually
