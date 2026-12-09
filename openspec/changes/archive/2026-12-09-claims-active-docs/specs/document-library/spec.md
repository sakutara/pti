## MODIFIED Requirements

### Requirement: Add photos
Documents SHALL only be added inside a claim whose documents are editable (draft, ready, need_info), by taking a photo or choosing image or PDF files. Each file SHALL be stored as its own document of that claim and its insured person, with its file and outbox ops in one transaction (images downscaled to at most 2400 px keeping colour, PDF unchanged); unreadable files SHALL be reported without losing the others; an image already in a live document of the same claim SHALL be skipped.

#### Scenario: document-library.add.capture
- **WHEN** the user takes a photo of a receipt in a draft claim
- **THEN** one document with one page is stored with that claim's `claimId` and `personId` in the same transaction as its file

#### Scenario: document-library.add.upload-many
- **WHEN** the user picks 3 images from the device at once in a claim
- **THEN** 3 documents of that claim are stored

#### Scenario: document-library.add.einvoice-pdf
- **WHEN** the user picks an e-invoice PDF in a claim
- **THEN** one document is stored with the file's bytes unchanged and a preview of its first page

#### Scenario: document-library.add.protected-pdf
- **WHEN** the user picks a password-protected PDF
- **THEN** it is not stored and the app says why

#### Scenario: document-library.add.low-resolution
- **WHEN** the user adds an image whose longest edge is under 1200 px
- **THEN** it is stored and marked as possibly not readable enough

#### Scenario: document-library.add.unreadable
- **WHEN** one of 3 picked files cannot be decoded
- **THEN** 2 documents are stored and the app names the file that failed

#### Scenario: document-library.add.duplicate
- **GIVEN** an image with the same sha256 already belongs to a live document of this claim
- **WHEN** the user adds it again to this claim
- **THEN** no second copy is stored and the app says it is already there

#### Scenario: document-library.add.locked
- **GIVEN** a claim in status `submitted`
- **WHEN** a document is added to it through the repo
- **THEN** nothing is stored and `error.claimLocked` is returned

#### Scenario: document-library.add.offline
- **GIVEN** the device is offline
- **WHEN** the user adds a photo to a claim
- **THEN** the document is stored and outbox ops are queued in the same transaction

#### Scenario: document-library.add.resync
- **GIVEN** 3 document writes were made offline
- **WHEN** the device comes back online
- **THEN** the sync engine flushes them and the outbox is empty

## ADDED Requirements

### Requirement: Edit claim documents
Inside a claim the user SHALL be able to set each document's category and, for invoices, its date and amount, including picking another amount read from the image; a low-resolution document SHALL be marked in the claim. Documents SHALL NOT be merged, given extra pages, or assigned to another person or claim.

#### Scenario: document-library.edit.invoice
- **WHEN** the user sets an invoice of the claim to date 2026-11-20 and amount 750000
- **THEN** those values are stored with `amountSource` "manual" and `amountConfirmed` true

#### Scenario: document-library.edit.invalid-amount
- **WHEN** the user enters 0, a negative or a non-integer amount
- **THEN** nothing is saved and an error is shown

#### Scenario: document-library.edit.invoice-date
- **GIVEN** an invoice of a draft claim read with date 2026-11-15
- **WHEN** the user changes "Ngày hóa đơn 1" to 2026-11-14
- **THEN** the document's `docDate` is 2026-11-14 and the pre-submission invoice-date check uses it

#### Scenario: document-library.edit.suggested-amount
- **GIVEN** an unconfirmed invoice of a draft claim with candidates 2718900 and 2500000
- **WHEN** the user taps the 2.500.000 suggestion in the invoice row
- **THEN** `amount` is 2500000, `amountSource` "ocr", `amountConfirmed` true and the claim total includes it

#### Scenario: document-library.edit.low-resolution-mark
- **GIVEN** a claim page stored with `lowResolution` true
- **WHEN** the check step and the viewer render it
- **THEN** the page card and the viewer header show "Ảnh có thể mờ"

#### Scenario: document-library.edit.category
- **WHEN** the user changes a page of the claim from "other" to "prescription"
- **THEN** the document's category is stored and the documents step counts it for the prescription requirement

#### Scenario: document-library.edit.offline
- **GIVEN** the device is offline
- **WHEN** the user changes a page's category in a draft claim
- **THEN** the document and its `document.upsert` op are stored in one transaction

#### Scenario: document-library.edit.resync
- **GIVEN** 2 document edits were made offline
- **WHEN** the device comes back online
- **THEN** their ops are flushed and the outbox is empty

### Requirement: Remove claim documents
Removing a document from a claim SHALL, after confirmation, soft-delete the document and its files in one transaction with their outbox ops, and SHALL NOT leave a document without a claim.

#### Scenario: document-library.remove.confirm
- **GIVEN** a draft claim with 3 pages
- **WHEN** the user removes one page and confirms
- **THEN** the claim has 2 pages and the removed document and its file have `deleted` 1 (the file with `bytes` 0), written with `document.delete` and `file.delete` ops in one transaction

#### Scenario: document-library.remove.need-info
- **GIVEN** a claim in `need_info` with built files
- **WHEN** the user removes a document and confirms
- **THEN** the built files are discarded in the same transaction

#### Scenario: document-library.remove.offline
- **GIVEN** the device is offline
- **WHEN** the user removes a document from a claim
- **THEN** the deletes and their outbox ops are stored in one transaction

#### Scenario: document-library.remove.resync
- **GIVEN** 2 documents were removed offline
- **WHEN** the device comes back online
- **THEN** their ops are flushed and the outbox is empty

#### Scenario: document-library.remove.a11y
- **WHEN** a page card renders its icon-only remove control
- **THEN** it is reachable by role `button` with an accessible name that includes the document name

#### Scenario: document-library.remove.locked
- **GIVEN** a claim in status `submitted`
- **WHEN** a removal of one of its documents is asked of the repo
- **THEN** nothing is written and `error.claimLocked` is returned

#### Scenario: document-library.remove.not-in-claim
- **GIVEN** a document of another claim
- **WHEN** its removal is asked for this claim
- **THEN** nothing is written, that document and its files included, and `error.documentNotInClaim` is returned

### Requirement: Same image in several claims
The same image MAY be added to more than one claim; each claim SHALL get its own document and file copy.

#### Scenario: document-library.add.other-claim
- **GIVEN** an image with the same sha256 belongs to a live document of another claim
- **WHEN** the user adds it to this claim
- **THEN** a new document of this claim with its own file is stored and the other claim's document is unchanged

### Requirement: No documents page
There SHALL be no documents page outside claims and no route `#/documents` or `#/documents/:id`.

#### Scenario: document-library.add.no-page
- **WHEN** the user opens `#/documents`
- **THEN** the app shows Trang chủ and replaces the hash with `#/`

### Requirement: Claim document viewer
The claim detail of every claim that is not archived, and the pages of the check step SHALL let the user open any document of the claim in a read-only viewer showing the page image, the document name, date and, for invoices, the amount, and SHALL let the user step through every page of the claim's documents (each page of a PDF included). The viewer SHALL be a modal dialog that takes focus, closes with Escape or its close control, and returns focus to the control that opened it.

#### Scenario: document-library.view.submitted
- **GIVEN** a submitted claim with an invoice photo and a 2-page PDF
- **WHEN** the user taps the invoice thumbnail in the claim detail
- **THEN** a dialog shows the invoice image with its name and amount and "Trang 1 / 1"

#### Scenario: document-library.view.pages
- **GIVEN** the viewer is open on the invoice photo of that claim
- **WHEN** the user taps "Trang sau" twice
- **THEN** page 1 then page 2 of the PDF are shown with the PDF's name

#### Scenario: document-library.view.close
- **WHEN** the user presses Escape in the viewer
- **THEN** the dialog closes and focus is on the thumbnail that opened it

#### Scenario: document-library.view.read-only
- **WHEN** the viewer is open for a claim in any status
- **THEN** it offers no edit, remove or category control

#### Scenario: document-library.view.offline
- **GIVEN** the device is offline
- **WHEN** the user opens a document of a paid claim
- **THEN** its pages are shown

#### Scenario: document-library.view.a11y
- **WHEN** the viewer renders
- **THEN** the close, previous and next controls are reachable by role `button` with the names "Đóng", "Trang trước", "Trang sau" and each page image has alt text "Trang {n}"

#### Scenario: document-library.view.layout.narrow
- **WHEN** the viewport is 360 px wide and the viewer is open
- **THEN** it fills the screen and the image, the close control and the paging controls are visible without horizontal scrolling

#### Scenario: document-library.view.layout.wide
- **WHEN** the viewport is 1280 px wide and the viewer is open
- **THEN** it is a centred dialog no wider than 48rem over a dimmed page

### Requirement: Deleted files free their bytes
Every deletion of a document file or built file SHALL keep the file record as a tombstone with `deleted` 1, an empty blob, `bytes` 0 and a new `updatedAt`, and queue `file.delete` in the same transaction. A backup SHALL export a tombstone as an empty entry and restore it. Every cleanup run, with or without consent, SHALL also empty the bytes of document and built files deleted before this change. Card files (`ownerType` person) SHALL never be changed by the cleanup or the purge.

#### Scenario: document-library.purge.tombstone
- **WHEN** the user removes a 1.2 MB page from a draft claim and confirms
- **THEN** its file record remains with `deleted` 1, `bytes` 0 and an empty blob

#### Scenario: document-library.purge.backup-roundtrip
- **GIVEN** a device with a tombstone file
- **WHEN** a backup is exported and restored on an empty device
- **THEN** the restore succeeds and the file is a tombstone there

#### Scenario: document-library.purge.no-resurrect
- **GIVEN** a backup exported while a document was live, after which the document was removed from its claim
- **WHEN** the backup is restored
- **THEN** the document and its file stay deleted and the file has `bytes` 0

### Requirement: Unused document cleanup
The app SHALL delete unused documents when it starts and right after a backup is restored. A document is unused only when it is live and either has no claim and was last changed more than 24 hours ago, or belongs to a claim on the device that is deleted. A document whose claim is not on the device, or with a file that is a card image or is in a live claim's built or last submitted files, SHALL be kept. Only files owned by the document SHALL be deleted.

#### Scenario: document-library.cleanup.no-claim
- **GIVEN** consent was given and a live document with `claimId` null last changed 2 days ago
- **WHEN** the app starts
- **THEN** the document has `deleted` 1, its files are tombstones and `document.delete` and `file.delete` ops are queued in the same transaction

#### Scenario: document-library.cleanup.recent
- **GIVEN** a live document with `claimId` null last changed 1 hour ago
- **WHEN** the cleanup runs
- **THEN** it is kept

#### Scenario: document-library.cleanup.deleted-claim
- **GIVEN** a live document whose claim is on the device with `deleted` 1
- **WHEN** the cleanup runs
- **THEN** the document is deleted

#### Scenario: document-library.cleanup.missing-claim
- **GIVEN** a live document whose `claimId` matches no claim on the device
- **WHEN** the cleanup runs
- **THEN** it is kept

#### Scenario: document-library.cleanup.live-claims
- **GIVEN** documents of claims in draft (wizard open at the capture step), ready, need_info, submitted and archived paid
- **WHEN** the cleanup runs
- **THEN** none of them is deleted

#### Scenario: document-library.cleanup.shared-file
- **GIVEN** an unused document one of whose file ids is in a live claim's `lastSubmittedFileIds`, and a person whose card front file exists
- **WHEN** the cleanup runs
- **THEN** that document, its files and the card file are kept

#### Scenario: document-library.cleanup.card-files
- **GIVEN** a person with a live card front file stored from a PDF and an older replaced card file with `deleted` 1
- **WHEN** the cleanup runs
- **THEN** both card files are unchanged, bytes included, and no op is queued for them

#### Scenario: document-library.cleanup.old-deleted-bytes
- **GIVEN** a file deleted before this change with `bytes` 900000
- **WHEN** the cleanup runs
- **THEN** its blob is empty and `bytes` is 0, its `updatedAt` is unchanged and no op is queued

#### Scenario: document-library.cleanup.after-restore
- **GIVEN** consent was given
- **WHEN** the user restores a backup from an older version that holds 2 documents with `claimId` null changed last month
- **THEN** after the restore both are deleted, and the restore result and Trang chủ say "Đã tự xóa 2 chứng từ cũ không thuộc hồ sơ nào."

#### Scenario: document-library.cleanup.offline
- **GIVEN** the device is offline
- **WHEN** the cleanup deletes a document
- **THEN** the deletes and their ops are stored in one transaction

#### Scenario: document-library.cleanup.resync
- **GIVEN** the cleanup deleted 2 documents offline
- **WHEN** the device comes back online
- **THEN** their ops are flushed and the outbox is empty

#### Scenario: document-library.cleanup.built-file
- **GIVEN** an unused document one of whose file ids is in a live claim's `bundleFileIds`
- **WHEN** the cleanup runs
- **THEN** the document and all its files are kept

#### Scenario: document-library.cleanup.last-submitted
- **GIVEN** an unused document one of whose file ids is in a live claim's `lastSubmittedFileIds`
- **WHEN** the cleanup runs
- **THEN** the document and all its files are kept

#### Scenario: document-library.cleanup.card-reference
- **GIVEN** an unused document one of whose file ids is a live person's `cardFrontFileId` or `cardBackFileId`
- **WHEN** the cleanup runs
- **THEN** the document and all its files are kept

#### Scenario: document-library.cleanup.dead-references
- **GIVEN** an unused document whose file is referenced only by a deleted claim or a deleted person
- **WHEN** the cleanup runs
- **THEN** the document is deleted

#### Scenario: document-library.cleanup.owned-files-only
- **GIVEN** an unused document listing a file whose `ownerType` is not `document` or whose `ownerId` is another document
- **WHEN** the cleanup runs
- **THEN** the unused document is deleted and that file is unchanged, bytes included, with no op

#### Scenario: document-library.cleanup.no-consent
- **GIVEN** a device without consent holding unused documents and a document file deleted before this change with `bytes` 900000
- **WHEN** the cleanup runs
- **THEN** every unused document and its files are unchanged, the deleted file has `bytes` 0 with `updatedAt` unchanged, and no op is queued

#### Scenario: document-library.cleanup.rerun
- **GIVEN** a cleanup has just deleted documents
- **WHEN** it runs again, or is started twice at the same time
- **THEN** each document and file is deleted and queued only once

#### Scenario: document-library.cleanup.recheck
- **GIVEN** a document was unused when the cleanup listed it
- **WHEN** it is attached to a live claim before its delete transaction starts
- **THEN** it and its files are kept

### Requirement: Cleanup notice
On a device that holds unused documents and has not consented, the app SHALL delete nothing and Trang chủ SHALL say how many and how large they are, that they will be deleted and cannot be recovered, with "Sao lưu trước" and "Xóa ngay"; consent SHALL be stored for that device only and SHALL only come from "Xóa ngay", never implicitly. After a cleanup that deleted documents, Trang chủ SHALL say how many, and Tài khoản SHALL show the latest cleanup.

#### Scenario: document-library.cleanup.notice-first
- **GIVEN** a device without consent holding 5 unused documents of 12.3 MB
- **WHEN** the user opens Trang chủ
- **THEN** nothing is deleted and a box says "Có 5 chứng từ cũ không thuộc hồ sơ nào (12,3 MB)" with "Sao lưu trước" and "Xóa ngay"

#### Scenario: document-library.cleanup.notice-consent
- **GIVEN** that box is shown
- **WHEN** the user taps "Xóa ngay"
- **THEN** consent is stored for this device only (not in backups), the 5 documents are deleted and the box is replaced by "Đã tự xóa 5 chứng từ cũ không thuộc hồ sơ nào."

#### Scenario: document-library.cleanup.notice-backup
- **WHEN** the user taps "Sao lưu trước" in that box
- **THEN** the Tài khoản backup section opens and nothing is deleted

#### Scenario: document-library.cleanup.restore-no-consent
- **GIVEN** a newly installed device without consent
- **WHEN** the user restores a backup holding 2 documents with `claimId` null changed last month
- **THEN** nothing is deleted, the restore result says "Có 2 chứng từ cũ không thuộc hồ sơ nào; xem Trang chủ." and Trang chủ shows the first-time box

#### Scenario: document-library.cleanup.log
- **GIVEN** a cleanup on 09/12/2026 deleted 3 documents
- **WHEN** the user opens Tài khoản
- **THEN** the storage section shows "Lần tự dọn gần nhất: 09/12/2026 · 3 chứng từ"

#### Scenario: document-library.cleanup.layout.narrow
- **WHEN** the viewport is 360 px wide and the first-time box is shown
- **THEN** its text and both buttons are visible without horizontal scrolling

#### Scenario: document-library.cleanup.layout.wide
- **WHEN** the viewport is 1280 px wide
- **THEN** the box is in the Trang chủ content column above the shortcuts

## REMOVED Requirements

### Requirement: Documents layout
**Reason**: The documents page is removed; documents are managed inside a claim (owner, 2026-12-09) and the claim screens carry their own layout scenarios (`document-library.view.layout.*`, `claims.wizard.layout.*`).
**Migration**: None needed; documents of live claims are reached through their claim, unused ones are cleaned up (`Unused document cleanup`).

### Requirement: Organise documents
**Reason**: Merging, extra pages, person and library filters belonged to the documents page, which is removed; documents are edited inside their claim (`Edit claim documents`).
**Migration**: None; merged and multi-page documents already stored keep all their pages.

### Requirement: Delete documents
**Reason**: There are no documents outside claims any more; removing a document from its claim deletes it (`Remove claim documents`).
**Migration**: None; documents without a claim are handled by `Unused document cleanup`.
