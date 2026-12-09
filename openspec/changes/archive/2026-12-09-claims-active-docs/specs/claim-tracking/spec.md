## MODIFIED Requirements

### Requirement: Status updates
The claim detail SHALL let the user record the outcome reported by email, allowing only the transitions submitted → need_info | approved | partially_approved | rejected, need_info → submitted (through supplementary submission) | rejected, approved | partially_approved → paid, and rejected → draft (only through reopening for resubmission), and SHALL require an amount not greater than the total and a reason for partially approved, and a reason for rejected.

#### Scenario: claim-tracking.status.partial
- **GIVEN** a submitted claim with total 750000
- **WHEN** the user records partially approved with amount 500000 and reason "Thuốc bổ không được chi trả"
- **THEN** status is `partially_approved`, `approvedAmount` is 500000, `rejectionReason` is stored and a `claimEvents` entry is added

#### Scenario: claim-tracking.status.amount-too-high
- **WHEN** the user records partially approved with amount 800000 for a total of 750000
- **THEN** nothing is saved and an error is shown

#### Scenario: claim-tracking.status.invalid-transition
- **GIVEN** a claim in status `paid`
- **WHEN** the detail renders
- **THEN** no new outcome is offered

#### Scenario: claim-tracking.status.offline
- **GIVEN** the device is offline
- **WHEN** the user records an outcome
- **THEN** the claim and the event are stored and outbox ops are queued in the same transaction

#### Scenario: claim-tracking.status.resync
- **GIVEN** 2 outcomes were recorded offline
- **WHEN** the device comes back online
- **THEN** their outbox ops are flushed and the outbox is empty

## ADDED Requirements

### Requirement: Approved amount from the total
Recording approved SHALL take the claim total as the approved amount without asking the user for it; the outcome form SHALL show that amount read-only.

#### Scenario: claim-tracking.status.approved-auto
- **GIVEN** a submitted claim with total 750000
- **WHEN** the user chooses "Được duyệt" in the outcome form
- **THEN** no amount field is shown, the form shows "750.000 đ" as the approved amount, and saving stores status `approved`, `approvedAmount` 750000 and a `claimEvents` entry with amount 750000

#### Scenario: claim-tracking.status.approved-repo-default
- **GIVEN** a submitted claim with total 750000
- **WHEN** the repo records approved without an approved amount
- **THEN** `approvedAmount` is 750000

### Requirement: Archive completed claim
A completed claim (status `paid` or `rejected`) that is not archived SHALL offer "Lưu trữ hồ sơ". After an inline confirmation giving the number and size of the documents, the app SHALL in one transaction soft-delete the claim's documents, empty and soft-delete their files and the built files, clear `bundleFileIds` and `lastSubmittedFileIds`, and store a document summary (category, date, amount) and `archivedAt`, keeping every other claim field and every event.

#### Scenario: claim-tracking.archive.run
- **GIVEN** a paid claim with 4 documents of 6 files and 2 built files, total 750000 and approved amount 750000
- **WHEN** the user taps "Lưu trữ hồ sơ" and confirms
- **THEN** `archivedAt` is set, the 4 documents have `deleted` 1, the 8 files have `deleted` 1 and `bytes` 0, `bundleFileIds` and `lastSubmittedFileIds` are empty, `archivedDocuments` has 4 entries, and type, dates, facility, reason, totals, approved amount and all claim events are unchanged

#### Scenario: claim-tracking.archive.detail
- **GIVEN** an archived claim whose documents included an invoice of 300000 dated 15/11/2026
- **WHEN** the detail renders
- **THEN** it shows "Đã lưu trữ ngày", lists "Hóa đơn · 15/11/2026 · 300.000 đ" without thumbnails, and offers no "Lưu trữ hồ sơ"

#### Scenario: claim-tracking.archive.not-completed
- **GIVEN** a claim in `approved`
- **WHEN** the detail renders
- **THEN** no "Lưu trữ hồ sơ" is offered and a repo archive returns `error.claimNotCompleted`

#### Scenario: claim-tracking.archive.cancel
- **WHEN** the user taps "Lưu trữ hồ sơ" and then "Hủy"
- **THEN** nothing is written and focus returns to "Lưu trữ hồ sơ"

#### Scenario: claim-tracking.archive.old-backup
- **GIVEN** a backup exported before the claim was archived
- **WHEN** the user restores it
- **THEN** the claim stays archived and its documents and files stay deleted with `bytes` 0

#### Scenario: claim-tracking.archive.offline
- **GIVEN** the device is offline
- **WHEN** the user archives a claim
- **THEN** a `claim.upsert`, one `document.delete` per document and one `file.delete` per file are queued in the same transaction

#### Scenario: claim-tracking.archive.resync
- **GIVEN** a claim was archived offline
- **WHEN** the device comes back online
- **THEN** its ops are flushed and the outbox is empty

#### Scenario: claim-tracking.archive.a11y
- **WHEN** the end actions render
- **THEN** "Lưu trữ hồ sơ" and "Xóa hồ sơ" are reachable by role `button` with those names

#### Scenario: claim-tracking.archive.layout.narrow
- **WHEN** the viewport is 360 px wide and the archive confirmation is open
- **THEN** its text and both buttons are visible without horizontal scrolling

#### Scenario: claim-tracking.archive.layout.wide
- **WHEN** the viewport is 1280 px wide
- **THEN** the end actions and the confirmation are in the detail pane next to the claim list

#### Scenario: claim-tracking.archive.twice
- **GIVEN** an archived claim
- **WHEN** a repo archive is asked again
- **THEN** nothing is written, `archivedDocuments` is unchanged and `error.claimArchived` is returned

#### Scenario: claim-tracking.archive.scope
- **GIVEN** a paid claim, another claim of the same person with documents, and the person's card file
- **WHEN** the paid claim is archived
- **THEN** the other claim, its documents and files and the card file are unchanged, bytes included

### Requirement: Archived claim is read-only
An archived claim SHALL offer no resubmission, no outcome correction and no outcome form, and the repo SHALL refuse those changes with `error.claimArchived`. The archive and delete confirmations SHALL say they cannot be undone, and for a rejected claim that it can no longer be resubmitted.

#### Scenario: claim-tracking.archive.read-only
- **GIVEN** an archived rejected claim
- **WHEN** the detail renders
- **THEN** no "Sửa và nộp lại", "Sửa kết quả" or outcome form is offered, and a repo reopen, undo or status change returns `error.claimArchived`

#### Scenario: claim-tracking.archive.rejected-warning
- **GIVEN** a rejected claim
- **WHEN** the user taps "Lưu trữ hồ sơ"
- **THEN** the confirmation also says "Hồ sơ sẽ không nộp lại được nữa."

### Requirement: Delete completed claim
A completed claim (status `paid` or `rejected`, archived or not) SHALL offer "Xóa hồ sơ". After an inline confirmation stating the number and size of the documents and that it cannot be undone, the app SHALL in one transaction soft-delete the claim, its events and its documents, and empty and soft-delete their files and the built files, then show the claim list.

#### Scenario: claim-tracking.delete-completed.run
- **GIVEN** a paid claim with 3 documents and 4 events
- **WHEN** the user taps "Xóa hồ sơ" and confirms
- **THEN** the claim, the 4 events and the 3 documents have `deleted` 1, their files have `deleted` 1 and `bytes` 0, and the route is `#/claims`

#### Scenario: claim-tracking.delete-completed.archived
- **GIVEN** an archived rejected claim
- **WHEN** the user deletes it and confirms
- **THEN** the claim and its events have `deleted` 1

#### Scenario: claim-tracking.delete-completed.not-completed
- **GIVEN** a claim in `submitted`
- **WHEN** the detail renders
- **THEN** no "Xóa hồ sơ" is offered and a repo delete returns `error.claimNotCompleted`

#### Scenario: claim-tracking.delete-completed.cancel
- **WHEN** the user taps "Xóa hồ sơ" and then "Hủy"
- **THEN** nothing is written and focus returns to "Xóa hồ sơ"

#### Scenario: claim-tracking.delete-completed.offline
- **GIVEN** the device is offline
- **WHEN** the user deletes a completed claim
- **THEN** a `claim.delete`, one `claimEvent.delete` per event, one `document.delete` per document and one `file.delete` per file are queued in the same transaction

#### Scenario: claim-tracking.delete-completed.resync
- **GIVEN** a completed claim was deleted offline
- **WHEN** the device comes back online
- **THEN** its ops are flushed and the outbox is empty

#### Scenario: claim-tracking.delete-completed.scope
- **GIVEN** a paid claim, another claim of the same person with documents and events, and the person's card file
- **WHEN** the paid claim is deleted
- **THEN** the other claim, its events, documents and files and the card file are unchanged, bytes included
