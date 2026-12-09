## MODIFIED Requirements

### Requirement: Claim invoices
The invoices step SHALL let the user add invoices to the claim only by taking or uploading photos there, edit and confirm each invoice's date and amount, and remove an invoice from the claim after confirmation, which deletes it; `totalClaimed` SHALL always equal the sum of the confirmed amounts of the claim's invoices.

#### Scenario: claims.invoices.total
- **WHEN** the claim has confirmed invoices of 300000 and 450000
- **THEN** `totalClaimed` is 750000 and the step shows "750.000 đ"

#### Scenario: claims.invoices.unconfirmed
- **GIVEN** an invoice whose amount of 200000 was proposed by OCR and not confirmed
- **WHEN** the step renders
- **THEN** it is marked "Cần xác nhận" and is not part of the total

#### Scenario: claims.invoices.remove
- **GIVEN** invoices of 300000 and 450000
- **WHEN** the user removes the 450000 invoice and confirms
- **THEN** `totalClaimed` is 300000 and the invoice document and its files are soft-deleted

#### Scenario: claims.invoices.pick
- **GIVEN** documents of another claim of the same person
- **WHEN** the invoices step renders
- **THEN** no control offers to pick existing documents

### Requirement: Document checklist
The documents step SHALL list the requirements from `claim-requirements.json` that apply to the claim type and whose conditions hold for the claim (flags and claim total), mark each as required or optional, show its content checklist, treat a requirement as met when the claim has a document of one of its categories, and let the user add documents to the claim, remove a document from the claim after confirmation (which deletes it), or mark an optional requirement as not applicable.

#### Scenario: claims.docs.outpatient
- **WHEN** an outpatient claim without flags opens the documents step
- **THEN** the list contains prescription or medical book and VAT invoice as required

#### Scenario: claims.docs.breakdown-optional
- **GIVEN** a claim of any type, total or facility (including a public facility above 1000000 / 5000000)
- **WHEN** the documents step opens
- **THEN** the itemised bill is listed as optional, never required, because the invoice can replace it

#### Scenario: claims.docs.optical
- **WHEN** an optical claim opens the documents step
- **THEN** the examination record with a diagnosis, the glasses prescription and the invoice are required

#### Scenario: claims.docs.attach
- **WHEN** the user takes 2 photos for the prescription requirement
- **THEN** 2 documents of category prescription belong to the claim and the requirement is met

#### Scenario: claims.docs.reuse
- **GIVEN** a prescription photo that is already a document of another claim
- **WHEN** the user adds the same photo for this claim's requirement
- **THEN** a new document of this claim with its own file is stored and the requirement is met

#### Scenario: claims.docs.detach
- **WHEN** the user removes a document from the claim and confirms
- **THEN** the document and its files are soft-deleted, the requirement is re-evaluated and no document with `claimId` null is left behind

#### Scenario: claims.docs.remove-cancel
- **WHEN** the user taps remove and then "Hủy"
- **THEN** nothing is written and focus returns to the remove control

#### Scenario: claims.docs.progress
- **GIVEN** 3 required requirements of which 2 are met
- **WHEN** the documents step renders
- **THEN** it shows "2/3 chứng từ bắt buộc"

#### Scenario: claims.docs.a11y
- **WHEN** a requirement row renders its icon-only camera, pick-image and remove controls
- **THEN** each is reachable by role `button` with an accessible name that includes the requirement title

### Requirement: Invoice guidance
The documents step of a claim SHALL provide an invoice guidance card for the claim's insured person, telling the user to have the invoice issued to that person (full name, residential address matching the medical record, ID number recommended) and signed by them, on the treatment or discharge date, with an itemised bill and a tax lookup code, with a one-tap copy for each of the person's values.

#### Scenario: claims.invoice.person-name
- **GIVEN** the claim is for dependent "Nguyễn Thị B"
- **WHEN** the card opens from that claim
- **THEN** the buyer name, address and ID number are hers

#### Scenario: claims.invoice.copy
- **WHEN** the user taps copy next to the address
- **THEN** the address is written to the clipboard and a confirmation is shown

#### Scenario: claims.invoice.missing-address
- **GIVEN** the person has no address
- **WHEN** the card opens
- **THEN** it offers to add the address to the person

#### Scenario: claims.invoice.offline
- **GIVEN** the device is offline
- **WHEN** the user opens the invoice guidance card from a claim
- **THEN** all values are shown

### Requirement: Claim list
The Hồ sơ claim page SHALL list claims newest treatment date first with person, type, treatment date, total and status, SHALL filter by status group and by person, and SHALL let the user delete a draft after confirmation, which also deletes its documents.

#### Scenario: claims.list.filter
- **GIVEN** claims in status draft, submitted, need_info, approved and paid
- **WHEN** the user selects "Đang xử lý"
- **THEN** only the submitted, need_info and approved claims are listed

#### Scenario: claims.list.delete-draft
- **WHEN** the user deletes a draft and confirms
- **THEN** the claim, its documents and their files are soft-deleted and outbox ops are queued for each change in the same transaction

#### Scenario: claims.list.delete-draft-resync
- **GIVEN** a draft with 2 documents was deleted offline
- **WHEN** the device comes back online
- **THEN** the claim, document and file ops are flushed and the outbox is empty

#### Scenario: claims.list.no-delete-submitted
- **WHEN** the user views a submitted claim
- **THEN** no delete action is offered

## ADDED Requirements

### Requirement: Claim status groups
The claim list SHALL offer exactly the status groups "Đang hoạt động" (selected by default: Đang soạn and Đang xử lý), "Đang soạn" (draft, ready), "Đang xử lý" (submitted, need_info, approved, partially_approved), "Bị từ chối" (rejected) and "Đã xong" (paid), and no group listing every claim.

#### Scenario: claims.list.default-active
- **GIVEN** claims in status draft, submitted, approved, partially_approved, rejected and paid
- **WHEN** the user opens the Hồ sơ page
- **THEN** "Đang hoạt động" is pressed and only the draft, submitted, approved and partially_approved claims are listed, not the rejected or paid ones

#### Scenario: claims.list.done
- **GIVEN** claims in status approved, rejected and paid
- **WHEN** the user selects "Đã xong"
- **THEN** only the paid claim is listed and it opens its detail

#### Scenario: claims.list.rejected
- **GIVEN** claims in status rejected, paid and draft
- **WHEN** the user selects "Bị từ chối"
- **THEN** only the rejected claim is listed and its detail offers "Sửa và nộp lại"

#### Scenario: claims.list.archived-mark
- **GIVEN** an archived paid claim
- **WHEN** the user selects "Đã xong"
- **THEN** the claim is listed with the mark "Đã lưu trữ"

#### Scenario: claims.list.no-all
- **WHEN** the Hồ sơ page renders
- **THEN** the status chips are exactly "Đang hoạt động", "Đang soạn", "Đang xử lý", "Bị từ chối", "Đã xong"

#### Scenario: claims.list.layout.narrow
- **WHEN** the viewport is 360 px wide
- **THEN** the five status chips wrap without horizontal scrolling above the list

#### Scenario: claims.list.layout.wide
- **GIVEN** the viewport is 1280 px wide and an approved claim is open in the detail pane
- **WHEN** the user records it as paid
- **THEN** the claim leaves the "Đang hoạt động" list and its detail stays open

### Requirement: Invoice guidance only in claims
Trang chủ and the person pages SHALL NOT offer the invoice guidance card, and `#/invoice-guide` SHALL NOT be a route.

#### Scenario: claims.invoice.not-on-home
- **WHEN** the user opens Trang chủ
- **THEN** there is no "Xuất hóa đơn" shortcut

#### Scenario: claims.invoice.old-route
- **WHEN** the user opens `#/invoice-guide`
- **THEN** the app shows Trang chủ and replaces the hash with `#/`

### Requirement: Status text not selectable
Status information SHALL NOT be selectable as text: the status group chips, each claim row of the list, the status label of the claim detail, the overdue, originals-pending and archived marks, the date and status label of each timeline entry, and the claim counts on Trang chủ. Reasons, notes and amounts SHALL stay selectable.

#### Scenario: claims.status-text.list
- **WHEN** the Hồ sơ page renders a claim row and the status chips
- **THEN** their computed `user-select` is `none`

#### Scenario: claims.status-text.detail
- **WHEN** the detail of an overdue submitted claim renders
- **THEN** the status label, the overdue mark and each timeline entry's date and status label have computed `user-select` `none`

#### Scenario: claims.status-text.reason-selectable
- **WHEN** the detail of a rejected claim with a reason renders
- **THEN** the reason text and the amounts do not have `user-select` `none`
