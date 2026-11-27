## MODIFIED Requirements

### Requirement: Manage dependents
The user SHALL be able to add, edit and delete dependents, each with relation (spouse, child, parent, other), full name, date of birth, tier, member type (sponsored or voluntary), policyholder, contract number, card number and validity only.

#### Scenario: account.dependents.add
- **WHEN** the user adds a dependent "Nguyễn Thị B", relation spouse, date of birth 1992-03-10, tier 3, member type voluntary
- **THEN** a person with `role` "dependent" is stored and appears in the person list

## ADDED Requirements

### Requirement: Personal data kept
The app SHALL store only the personal fields the claim form or the card wallet uses: no ID number and no address for anyone; phone, email, employee code, job title and bank for the employee only. Version 5 of the database SHALL clear those fields where they were stored before. On the person page the benefits link SHALL come right after the card photo.

#### Scenario: account.person.minimal-fields
- **WHEN** the person page of a dependent is shown
- **THEN** it has no ID number, address, phone, email, employee code, job title or bank fields, and the employee page has no ID number or address

#### Scenario: account.person.minimal-upgrade
- **GIVEN** a database at version 4 with a dependent that has an ID number, address, phone and bank
- **WHEN** the app opens it
- **THEN** those fields are null

#### Scenario: account.person.benefits-first
- **WHEN** a saved person's page is shown
- **THEN** the "Quyền lợi" link comes right after the card photo section and before the form
