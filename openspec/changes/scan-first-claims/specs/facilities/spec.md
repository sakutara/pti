## MODIFIED Requirements

### Requirement: Excluded facilities
The page SHALL let the user look up excluded (blacklisted) facilities through a small link at the end of the filters, not a control under the search box; that view SHALL explain that PTI pays nothing for costs incurred there and offer a way back, and excluded facilities SHALL NOT appear in the direct-billing list.

#### Scenario: facilities.blacklist.view
- **WHEN** the user follows "Tra cứu cơ sở loại trừ"
- **THEN** only facilities with `blacklisted` true are listed, under a warning that PTI does not pay costs there, with a "Về cơ sở bảo lãnh" control

#### Scenario: facilities.blacklist.separate
- **WHEN** the default view is shown
- **THEN** no facility with `blacklisted` true is listed

#### Scenario: facilities.blacklist.compact
- **WHEN** the default view is shown
- **THEN** no "Cơ sở loại trừ" button is shown in the results header
