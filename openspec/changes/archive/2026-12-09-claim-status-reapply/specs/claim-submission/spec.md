## MODIFIED Requirements

### Requirement: Supplementary submission
For a claim in `need_info`, the app SHALL let the user attach more photos, edit the check-step fields except the claim type and the insured person, and send again through the same send step (Gmail or mailto), with the subject prefixed "[Bổ sung] ", the claim form rebuilt and the document PDF containing only the photos added since the last submission.

#### Scenario: claim-submission.supplement.subject
- **GIVEN** a claim in `need_info`
- **WHEN** the email is composed
- **THEN** the subject starts with "[Bổ sung] HS YCBT – "

#### Scenario: claim-submission.supplement.bundle
- **GIVEN** 4 photos were sent before and 1 photo was added after `need_info`
- **WHEN** the supplementary files are built
- **THEN** the document PDF has 1 page, the new photo, and the claim form is attached

#### Scenario: claim-submission.supplement.fields
- **GIVEN** a claim in `need_info`
- **WHEN** the user opens the check step
- **THEN** the diagnosis, dates, facility and reason are editable, the claim type and the insured person are not, and the status stays `need_info`

#### Scenario: claim-submission.supplement.no-reread
- **GIVEN** a claim in `need_info` with a diagnosis the user typed
- **WHEN** the user adds a photo and continues to the check step
- **THEN** reading does not overwrite any claim field

## ADDED Requirements

### Requirement: Stale files discarded
The built files (`bundleFileIds`) SHALL be soft-deleted and cleared, in the same transaction as the change and with a `file.delete` op per file, when a claim enters `need_info` (recorded or by undo), when a rejected claim is reopened, and when a `need_info` claim's fields or attached documents change. A change of the supplement text alone SHALL NOT clear them. The send step SHALL only be offered when built files exist.

#### Scenario: claim-submission.supplement.rebuild-first
- **GIVEN** a claim recorded as `need_info` after a submission
- **WHEN** the check step renders before new files are built
- **THEN** `bundleFileIds` is empty, the previous files are soft-deleted and the send step is not offered

#### Scenario: claim-submission.supplement.stale-after-edit
- **GIVEN** a `need_info` claim whose supplementary files are built
- **WHEN** the user changes the diagnosis or attaches a photo
- **THEN** the built files are cleared and the user must build again before sending

#### Scenario: claim-submission.supplement.text-keeps-files
- **GIVEN** a `need_info` claim whose supplementary files are built
- **WHEN** the user edits only the supplement text
- **THEN** the built files stay and the email body uses the new text

#### Scenario: claim-submission.supplement.undo-clears
- **GIVEN** a claim recorded need_info, supplementary files built, then recorded rejected
- **WHEN** the user undoes the rejection
- **THEN** the claim is `need_info` with `bundleFileIds` empty

### Requirement: Supplement text
For a supplementary submission or a resubmission after rejection, the check step SHALL offer a "Thông tin bổ sung" text that is added to the email body under "Thông tin bổ sung:". A supplementary submission SHALL be buildable with at least one new photo or a non-empty text; with no new photo only the claim form is attached. On send the text SHALL become the submitted event's note and `supplementText` SHALL be cleared.

#### Scenario: claim-submission.supplement.text-only
- **GIVEN** a claim in `need_info` with no new photo and supplement text "Mã chẩn đoán đúng là J02.9"
- **WHEN** the user builds the files and sends by mailto
- **THEN** only the claim form is attached, the body contains "Thông tin bổ sung:" and the text, and the claim becomes `submitted` with the text as the event note and `supplementText` null

#### Scenario: claim-submission.supplement.nothing-new
- **GIVEN** a claim in `need_info` with no new photo and an empty supplement text
- **WHEN** the user builds the files
- **THEN** nothing is stored and "Thêm ảnh mới hoặc viết thông tin bổ sung" is shown

#### Scenario: claim-submission.supplement.first-ignores-text
- **GIVEN** a claim never submitted
- **WHEN** the email is composed
- **THEN** the body has no "Thông tin bổ sung:" section

#### Scenario: claim-submission.supplement.long-text
- **WHEN** the supplement text is longer than 1000 characters
- **THEN** the hint "Văn bản dài, nên gửi qua Gmail" is shown

#### Scenario: claim-submission.supplement.offline
- **GIVEN** the device is offline
- **WHEN** the user writes supplement text and leaves the field
- **THEN** the claim is stored with the text and a `claim.upsert` op is queued in the same transaction

#### Scenario: claim-submission.supplement.resync
- **GIVEN** supplement text was saved offline
- **WHEN** the device comes back online
- **THEN** the op is flushed and the outbox is empty

#### Scenario: claim-submission.supplement.layout.narrow
- **WHEN** the viewport is 360 px wide and a `need_info` claim is at the check step
- **THEN** the request box and the supplement text come before the first field without horizontal scrolling

#### Scenario: claim-submission.supplement.layout.wide
- **WHEN** the viewport is 1280 px wide
- **THEN** the request box and the supplement text are inside the wizard content column
