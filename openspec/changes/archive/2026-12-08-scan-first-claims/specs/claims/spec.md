## MODIFIED Requirements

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
