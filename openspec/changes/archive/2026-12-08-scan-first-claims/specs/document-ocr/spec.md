## MODIFIED Requirements

### Requirement: Reading queue
Documents added by the claim flow (every category) and invoices without a confirmed amount SHALL be queued for reading and processed one at a time whenever the model is ready; a reading failure SHALL leave the document editable by hand.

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
- **THEN** its status is "failed", the next one is processed and the editor offers to read it again

#### Scenario: document-ocr.queue.claim-pages
- **WHEN** the claim flow adds a prescription photo with category "other"
- **THEN** it is read, classified as "prescription" and its text and date are stored

## ADDED Requirements

### Requirement: Document classification
A page read with category "other" SHALL be classified from its text by weighted title and keyword phrases matched without accents (titles in the first 4 lines count three times); a score under 2 SHALL leave it as "other".

#### Scenario: document-ocr.classify.titles
- **GIVEN** the recognised lines of a prescription, a discharge paper, a dental treatment sheet, a lab result, an e-invoice and a retail invoice
- **THEN** they are classified prescription, discharge, dental-record, lab-result, invoice and invoice

#### Scenario: document-ocr.classify.unknown
- **GIVEN** the lines "Cảm ơn quý khách"
- **THEN** the category stays "other"

### Requirement: Claim extraction
The app SHALL derive the claim fields from the text of all its pages: type, treatment, admission and discharge dates, facility (matched against the dataset, else the printed name), diagnosis, a short reason, days off and situation flags, matching labels without accents so OCR accent errors do not matter.

#### Scenario: document-ocr.extract-claim.inpatient
- **GIVEN** a discharge paper with "Vào viện lúc … ngày 10/11/2026", "Ra viện lúc … ngày 14/11/2026", "Phẫu thuật nội soi" and "Nghỉ ngơi 10 ngày"
- **THEN** the type is inpatient, admission 2026-11-10, discharge 2026-11-14, days off 10, and surgery and multi-day flags are set

#### Scenario: document-ocr.extract-claim.dental
- **GIVEN** a dental sheet read as "Chẫn đoàn: Sâu răng 36, viêm tủy" and "Ngày khám: 20/10/2026"
- **THEN** the type is dental, the diagnosis "Sâu răng 36, viêm tủy", the treatment date 2026-10-20 and the root-canal flag is set
