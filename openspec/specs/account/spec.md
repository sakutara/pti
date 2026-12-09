# account Specification

## Purpose
Tài khoản, người được bảo hiểm, thẻ bảo hiểm và cài đặt claim lưu trên thiết bị.

## Requirements

### Requirement: Onboarding creates the local account
On first launch the app SHALL ask for the holder's required details (full name, date of birth, tier 1–4; the holder's member type is employee) and optional details (ID number, phone, email, address, employee code, job title, policyholder name, contract/certificate code, card number, card validity), then create exactly one `account` record and one holder `person`, without any login or network call.

#### Scenario: account.onboarding.create
- **GIVEN** no account exists
- **WHEN** the user enters full name "Nguyễn Văn A", date of birth 1990-05-01, tier 2 and confirms
- **THEN** one account with `administrator` "marsh" and one person with `role` "holder", `relation` "self" are stored
- **AND** the app navigates to Trang chủ

#### Scenario: account.onboarding.validation
- **WHEN** the user confirms with an empty full name or a date of birth in the future
- **THEN** nothing is stored and the invalid field shows an error message

#### Scenario: account.onboarding.no-network
- **GIVEN** the device is offline
- **WHEN** the user completes onboarding
- **THEN** the account is created and no network request is made

#### Scenario: account.onboarding.install-hint
- **GIVEN** the app is not running as an installed app (`display-mode` is not `standalone`)
- **WHEN** onboarding completes
- **THEN** a one-time hint explains how to add the app to the home screen and that data lives only on this device

### Requirement: Edit holder and claim settings
The Tài khoản page SHALL let the user edit every holder field and the claim settings shared by every insured person of the account: administrator (fixed to Marsh, read-only in this phase), claim email and CC addresses. The email fields SHALL start filled with what will be used (the account's values, else the administrator defaults) and SHALL NOT be saved empty. A value equal to the default SHALL be stored as unset.

#### Scenario: account.settings.defaults
- **GIVEN** an account with no claim email or CC of its own and the Marsh administrator file
- **WHEN** the Tài khoản page opens
- **THEN** the administrator shows "Marsh Việt Nam" read-only, the claim email field shows "nhanhsbt.mn@pti.com.vn" and the CC field "vietnamMMBclaims@marsh.com"
- **AND** saving unchanged stores `claimEmail` null and `claimCc` []

#### Scenario: account.settings.claim-email
- **WHEN** the user changes the claim email to "claims@example.com" and CC to "vietnamMMBclaims@marsh.com, me@example.com"
- **THEN** `account.claimEmail` is "claims@example.com" and `account.claimCc` is ["vietnamMMBclaims@marsh.com", "me@example.com"]

#### Scenario: account.settings.required
- **WHEN** the user empties the claim email or CC field and saves
- **THEN** nothing is saved and the emptied field shows a required error

#### Scenario: account.settings.invalid-email
- **WHEN** the user enters "abc" as claim email
- **THEN** the value is not saved and the field shows an email-format error

#### Scenario: account.settings.offline
- **GIVEN** the device is offline
- **WHEN** the user changes the holder's phone number
- **THEN** the change is stored and an outbox op `person.upsert` is queued in the same transaction

#### Scenario: account.settings.resync
- **GIVEN** 2 account edits were made offline
- **WHEN** the device comes back online
- **THEN** the sync engine flushes both ops through the active adapter and the outbox is empty

#### Scenario: account.layout.narrow
- **WHEN** the viewport is 360 px wide
- **THEN** the holder, dependents, claim settings and backup sections are stacked in one column

#### Scenario: account.layout.wide
- **WHEN** the viewport is 1280 px wide
- **THEN** the person list is shown in a left pane and the selected person's form in a right pane

### Requirement: Manage dependents
The user SHALL be able to add, edit and delete dependents, each with relation (spouse, child, parent, other), full name, date of birth, tier, member type (sponsored or voluntary), policyholder, contract number, card number and validity only.

#### Scenario: account.dependents.add
- **WHEN** the user adds a dependent "Nguyễn Thị B", relation spouse, date of birth 1992-03-10, tier 3, member type voluntary
- **THEN** a person with `role` "dependent" is stored and appears in the person list

### Requirement: Payout bank account of the employee
Only the employee (holder) SHALL declare the bank account that receives claim payouts, for their own claims and their dependents'. The bank SHALL be picked from the NAPAS bank list (copied from chia-tien) with accent-insensitive search; it is stored as "<short name> - <full name>". A claim's own bank, then the holder's, is used on the claim form; a dependent's bank or the account default bank stored before this rule is used only when the holder has none.

#### Scenario: account.bank.holder-only
- **WHEN** the user picks "Vietcombank (VCB)" after typing "vietcom", account holder "NGUYEN VAN A" and number "0123" on the employee page
- **THEN** the holder's bank is stored with bankName "Vietcombank - Ngân hàng TMCP Ngoại thương Việt Nam"
- **AND** a dependent's page shows no bank fields

#### Scenario: account.bank.dependent-payout
- **GIVEN** a holder with a bank account and a dependent with an older bank account of its own
- **WHEN** the claim form is built for the dependent
- **THEN** the holder's account is printed

#### Scenario: account.dependents.delete
- **WHEN** the user deletes a dependent and confirms
- **THEN** the person is soft-deleted (`deleted` = 1), disappears from the list, and an outbox op `person.delete` is queued

#### Scenario: account.dependents.holder-not-deletable
- **WHEN** the user views the holder
- **THEN** no delete action is offered

### Requirement: Card photo first
The person page and onboarding SHALL start with the insurance card photo: the card front only (PTI cards have no back), taken with the camera, or picked from files as an image or a PDF, and stored after downscaling as an image. A photo picked before the person exists is stored right after the person is saved.

#### Scenario: card-scan.front-only
- **WHEN** the person page renders
- **THEN** the card section is the first section and offers only the card front

#### Scenario: card-scan.pick-accepts-pdf
- **WHEN** the card section renders its "pick from files" control
- **THEN** its file input accepts images and `application/pdf`, and the camera input accepts images only

### Requirement: Card fields read on the device
When the on-device reading model is present, the card photo SHALL be read with VietOCR and the fields found (full name, date of birth, card number, contract code, policyholder, validity, tier, ID number, employee code) copied onto the form for the user to check before saving. Without the model the photo is kept, the model download is offered, and reading starts once it is ready.

#### Scenario: card-scan.ocr.autofill
- **GIVEN** the reading model is ready
- **WHEN** the user picks a card photo whose text reads "Họ tên/Full name: NGUYỄN VĂN THẾ" and "Hiệu lực/Valid: 01/01/2026 - 31/12/2026"
- **THEN** full name "Nguyễn Văn Thế", valid from 2026-01-01 and valid to 2026-12-31 are filled in and a status says how many fields were filled

#### Scenario: card-scan.ocr.merge
- **GIVEN** the prepared copy reads the name "LEVAN AN" and the photo as taken reads "LE VAN AN"
- **WHEN** both readings are combined
- **THEN** the name "Le Van An" is filled in

#### Scenario: card-scan.ocr.no-model
- **GIVEN** the reading model is not downloaded
- **WHEN** the user picks a card photo
- **THEN** the photo is stored, nothing is read, and the model download offer is shown

### Requirement: Card wallet
Each person's card front image SHALL be viewable full screen with the person's name, card number and validity, offline. A card back stored before the front-only rule is still shown.

#### Scenario: account.card.capture
- **WHEN** the user picks a 4000 × 3000 JPEG as card front for the holder
- **THEN** a `files` record of kind "card-front" is stored whose longest edge is at most 2000 px
- **AND** the holder's `cardFrontFileId` points to it

#### Scenario: account.card.replace
- **GIVEN** the holder already has a card front image
- **WHEN** the user picks a new image
- **THEN** the old file is soft-deleted and the new one is linked

#### Scenario: account.card.view-offline
- **GIVEN** the device is offline and the holder has a card front image
- **WHEN** the user opens the card wallet
- **THEN** the image is shown full screen with full name, card number and validity dates

#### Scenario: account.card.expired-warning
- **GIVEN** a card whose `cardValidTo` is before today
- **WHEN** the card is shown
- **THEN** a warning "Thẻ đã hết hiệu lực" is visible

#### Scenario: account.card.a11y
- **WHEN** the card wallet renders its icon-only controls (next card, previous card, close)
- **THEN** each is reachable by role `button` with an accessible name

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

### Requirement: Card from a PDF file
A card picked as a PDF SHALL be rendered on the device (no network) and stored as a JPEG `card-front` file of at most 2000 px on its longest edge; the PDF itself SHALL NOT be stored. A one-page PDF SHALL use that page; a PDF with several pages SHALL let the user choose the page, page 1 first. A password-protected, unreadable or larger than 20 MB PDF SHALL be refused with a message and the current card SHALL stay.

#### Scenario: card-scan.pdf.one-page
- **WHEN** the user picks a one-page PDF e-card for the holder
- **THEN** a `files` record of kind "card-front" with mime `image/jpeg` and longest edge at most 2000 px is stored, the holder's `cardFrontFileId` points to it and no PDF file is stored

#### Scenario: card-scan.pdf.pages
- **GIVEN** a PDF with 3 pages, one card per page
- **WHEN** the user picks it
- **THEN** page 1 is shown with "Trang 1 / 3", the user can move to page 2 and tap "Dùng trang này", and only page 2 is stored as the card

#### Scenario: card-scan.pdf.cancel
- **GIVEN** the page chooser is open
- **WHEN** the user taps "Hủy"
- **THEN** nothing is stored and the previous card stays

#### Scenario: card-scan.pdf.refused
- **WHEN** the user picks a password-protected PDF, a damaged PDF or a 25 MB PDF
- **THEN** nothing is stored, the previous card stays and the app says why

#### Scenario: card-scan.pdf.offline
- **GIVEN** the device is offline
- **WHEN** the user picks a PDF e-card
- **THEN** it is rendered and stored, and the `file.upsert` and `person.upsert` ops are queued in the same transaction

#### Scenario: card-scan.pdf.resync
- **GIVEN** a PDF card was stored offline
- **WHEN** the device comes back online
- **THEN** its ops are flushed and the outbox is empty

#### Scenario: card-scan.pdf.wallet
- **GIVEN** the holder's card was stored from a PDF
- **WHEN** the user opens the card wallet offline
- **THEN** the rendered image is shown full screen like a photo card

#### Scenario: card-scan.pdf.a11y
- **WHEN** the page chooser renders
- **THEN** previous, next, "Dùng trang này" and "Hủy" are reachable by role `button` with accessible names and the page image has alt text "Trang {n}"

#### Scenario: card-scan.pdf.layout.narrow
- **WHEN** the viewport is 360 px wide and the page chooser is open
- **THEN** the page image and its controls are visible without horizontal scrolling

#### Scenario: card-scan.pdf.layout.wide
- **WHEN** the viewport is 1280 px wide
- **THEN** the page chooser is a centred dialog no wider than 48rem

### Requirement: Card fields from a PDF text layer
When the chosen PDF page has a text layer, the card fields SHALL be read from that page's text without the reading model; otherwise the rendered page SHALL be read with VietOCR like a photo.

#### Scenario: card-scan.pdf.text-layer
- **GIVEN** the reading model is not downloaded and a PDF page whose text holds "Họ tên/Full name: NGUYỄN VĂN THẾ"
- **WHEN** the user uses that page as the card
- **THEN** full name "Nguyễn Văn Thế" is filled in and no model download is needed

#### Scenario: card-scan.pdf.scanned
- **GIVEN** the reading model is ready and a PDF page without a text layer
- **WHEN** the user uses that page as the card
- **THEN** the rendered image is read with VietOCR and the fields found are filled in

#### Scenario: card-scan.pdf.scanned-no-model
- **GIVEN** the reading model is not downloaded and a PDF page without a text layer
- **WHEN** the user uses that page as the card
- **THEN** the image is stored, nothing is read and the model download offer is shown
