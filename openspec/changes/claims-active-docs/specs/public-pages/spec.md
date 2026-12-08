## ADDED Requirements

### Requirement: Privacy page describes local deletion
`/privacy/` SHALL say, in Vietnamese and English, that archiving a completed claim deletes its document files, that deleting a completed claim removes the claim and its documents, that unused documents are deleted automatically after a first notice, and that none of these can be undone.

#### Scenario: public-pages.privacy.deletion
- **WHEN** `/privacy/` is read
- **THEN** its deletion section names archiving, deleting a completed claim and the automatic cleanup in both languages and says they cannot be undone
