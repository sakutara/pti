## MODIFIED Requirements

### Requirement: Reading queue
Documents added by the claim flow (every category) and invoices without a confirmed amount SHALL be queued for reading and processed one at a time whenever the model is ready; a reading failure SHALL leave the document editable by hand, and the page card of the claim SHALL offer to read a failed page again while the claim's documents are editable.

#### Scenario: document-ocr.queue.offline
- **GIVEN** the device is offline and the model is not downloaded
- **WHEN** the user adds an invoice photo
- **THEN** the document is stored with `ocrStatus` "pending" and the user can type the amount

#### Scenario: document-ocr.queue.resync
- **GIVEN** 3 invoices are pending
- **WHEN** the model becomes ready
- **THEN** they are read one after another and their status becomes "done"

#### Scenario: document-ocr.queue.failure
- **WHEN** reading a document fails
- **THEN** its status is "failed", the next one is processed and its page card in the claim shows "Đọc không được" with a "Đọc lại" control

#### Scenario: document-ocr.queue.retry
- **GIVEN** a draft claim with a page whose status is "failed"
- **WHEN** the user taps "Đọc lại" on that page
- **THEN** its status becomes "pending" and the reading queue starts

#### Scenario: document-ocr.queue.claim-pages
- **WHEN** the claim flow adds a prescription photo with category "other"
- **THEN** it is read, classified as "prescription" and its text and date are stored
