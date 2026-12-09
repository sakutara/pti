## MODIFIED Requirements

### Requirement: Card photo first
The person page and onboarding SHALL start with the insurance card photo: the card front only (PTI cards have no back), taken with the camera, or picked from files as an image or a PDF, and stored after downscaling as an image. A photo picked before the person exists is stored right after the person is saved.

#### Scenario: card-scan.front-only
- **WHEN** the person page renders
- **THEN** the card section is the first section and offers only the card front

#### Scenario: card-scan.pick-accepts-pdf
- **WHEN** the card section renders its "pick from files" control
- **THEN** its file input accepts images and `application/pdf`, and the camera input accepts images only

## ADDED Requirements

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
