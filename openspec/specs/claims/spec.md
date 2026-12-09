# claims Specification

## Purpose
Soạn hồ sơ bồi thường theo từng bước, kiểm tra trước khi nộp và quản lý chứng từ của hồ sơ.

## Requirements

### Requirement: Claim wizard
The app SHALL create a claim in three steps: capture documents (photos or PDFs, for a chosen insured person), reading (on-device OCR of every page) and check & send. The claim SHALL be saved as a `draft` from the first added page, its fields SHALL be filled from the reading, and the user SHALL only check, correct and send on the last step. Leaving and reopening a draft SHALL resume at its step.

#### Scenario: claims.wizard.create-draft
- **WHEN** the user picks the holder and adds the first photo
- **THEN** a claim with status `draft` and the holder's `personId` is stored and the photo is attached to it as a document waiting to be read

#### Scenario: claims.wizard.prefilled
- **GIVEN** the pages read are a prescription with "Chẩn đoán: J02.9 - Viêm họng cấp, không xác định" dated 15/11/2026 from a facility in the dataset, and an invoice of 1.250.000
- **WHEN** reading finishes
- **THEN** the check step opens with type outpatient, treatment date 2026-11-15, the facility picked, diagnosis and reason "Viêm họng cấp" filled, and one invoice of 1250000 to confirm

#### Scenario: claims.wizard.no-model
- **GIVEN** the reading model is not downloaded
- **WHEN** the user reaches the reading step
- **THEN** the model download is offered and the user can skip to the check step and fill the fields by hand

#### Scenario: claims.wizard.resume
- **GIVEN** a draft at the check step
- **WHEN** the user opens the draft
- **THEN** the wizard opens at the check step with the fields filled in

#### Scenario: claims.wizard.offline
- **GIVEN** the device is offline and the model is downloaded
- **WHEN** the user captures pages and they are read
- **THEN** the claim is filled and each write queues an outbox op `claim.upsert`

#### Scenario: claims.wizard.layout.narrow
- **WHEN** the viewport is 360 px wide
- **THEN** one step is shown at a time with a step indicator and the main action fixed at the bottom

#### Scenario: claims.wizard.fields
- **WHEN** the user opens the check step
- **THEN** the type offers outpatient, dental, optical (employee only), inpatient and maternity, and the filled fields are a short reason, date, facility (picked or typed), diagnosis, days off, situation flags, and admission and discharge dates for inpatient and maternity, all editable

#### Scenario: claims.wizard.accident-excluded
- **WHEN** the user opens the type selector on the check step
- **THEN** no accident or death type is offered and a note says those cases are handled directly with PTI, showing the hotline

#### Scenario: claims.wizard.facility-manual
- **WHEN** the facility read from the pages is not in the dataset, or the user types one that is not
- **THEN** the claim stores `facilityId` null and the printed or typed `facilityName`

#### Scenario: claims.wizard.resync
- **GIVEN** 4 claim writes were made offline
- **WHEN** the device comes back online
- **THEN** the sync engine flushes the 4 ops and the outbox is empty

#### Scenario: claims.wizard.layout.wide
- **WHEN** the viewport is 1280 px wide
- **THEN** the three steps are a left column and the current step is beside it, with the pre-check panel on the right

### Requirement: Pre-submission checks
The app SHALL evaluate for the claim's person and dates, and show as warnings that never prevent saving: card validity, days left to the claim deadline, invoice dates, a child's age, benefit coverage, excluded facilities and direct billing.

#### Scenario: claims.check.deadline
- **GIVEN** treatment date 2026-01-10 and `claimDeadlineDays` 365
- **WHEN** today is 2026-11-26
- **THEN** the check shows "Còn 45 ngày để nộp hồ sơ (hạn 10/01/2027)"

#### Scenario: claims.check.deadline-passed
- **GIVEN** treatment date 2025-10-01 and `claimDeadlineDays` 365
- **WHEN** today is 2026-11-26
- **THEN** the check shows a warning that the deadline passed on 01/10/2026

#### Scenario: claims.check.invoice-date
- **GIVEN** treatment date 2026-11-20 and an invoice dated 2026-11-23
- **WHEN** the check runs
- **THEN** it says to add the receipt or dispensing slip of the actual treatment date

#### Scenario: claims.check.discharge-date
- **GIVEN** an inpatient claim admitted 2026-11-01 and discharged 2026-11-05
- **WHEN** the checks run
- **THEN** the deadline counts from 05/11/2026 and an invoice dated 05/11 raises no date warning

#### Scenario: claims.check.child-age
- **GIVEN** a dependent of relation child born 2000-01-01
- **WHEN** the treatment date is 2026-03-01
- **THEN** the check warns that children are insured up to age 25
- **AND** a child born 2001-01-01 gets no such warning

#### Scenario: claims.check.optical-dependent
- **WHEN** the user picks a dependent
- **THEN** the optical claim type is not offered

#### Scenario: claims.check.card-invalid
- **GIVEN** the person's `cardValidTo` is 2025-12-31
- **WHEN** the treatment date is 2026-02-01
- **THEN** the check warns that the card was not valid on the treatment date

#### Scenario: claims.check.not-covered
- **GIVEN** the person's tier has no `maternity` benefit
- **WHEN** the claim type is maternity
- **THEN** the check warns "Hạng N không có quyền lợi thai sản"

#### Scenario: claims.check.blacklisted
- **GIVEN** the chosen facility has `blacklisted` true
- **WHEN** the check runs
- **THEN** it warns that PTI does not pay costs at this facility

#### Scenario: claims.check.direct-billing-hint
- **GIVEN** an outpatient claim at a facility with `outpatient` direct billing
- **WHEN** the check runs
- **THEN** it says this facility offers direct billing for outpatient care, so next time the person can bring the card and ID instead of paying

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
