## ADDED Requirements

### Requirement: Opt-in switch
The Tài khoản page SHALL offer "Cập nhật hồ sơ từ email PTI", off by default. Turning it on SHALL first show what is read and a link to `/privacy/`, then ask Google for the read permission. Turning it off SHALL delete the stored email updates and check time and keep claim statuses and events.

#### Scenario: pti-email-updates.switch.default-off
- **WHEN** the app runs with no saved choice
- **THEN** the switch is off and no request to the Gmail API reads mail

#### Scenario: pti-email-updates.switch.enable
- **WHEN** the user turns it on, reads the explanation and grants permission
- **THEN** the switch is on and a first check runs over the last 90 days

#### Scenario: pti-email-updates.switch.denied
- **WHEN** the user denies the Google permission
- **THEN** the switch stays off and nothing is stored

#### Scenario: pti-email-updates.switch.disable
- **GIVEN** the switch is on and updates are stored
- **WHEN** the user turns it off
- **THEN** the stored updates and check time are deleted, claim statuses and events are unchanged, and no further check runs

### Requirement: Daily check after 18:00
While the switch is on, a check SHALL be due once per Monday-to-Friday after 18:00 local time. A due check SHALL run when the app is open and holds a valid read token, and otherwise SHALL be offered as a one-tap action. The app SHALL NOT open a Google window without a user tap.

#### Scenario: pti-email-updates.schedule.due
- **GIVEN** the last check was Monday 18:05
- **WHEN** the app is opened Tuesday at 18:01
- **THEN** a check is due

#### Scenario: pti-email-updates.schedule.not-due
- **GIVEN** the last check was Friday 18:05
- **WHEN** the app is opened on Sunday
- **THEN** no check is due

#### Scenario: pti-email-updates.schedule.needs-tap
- **GIVEN** a check is due and there is no valid token
- **WHEN** the home page renders
- **THEN** it shows "Kiểm tra email PTI" and no Google window opens

#### Scenario: pti-email-updates.schedule.failed
- **WHEN** a check fails because of the network or an expired token
- **THEN** the check time is not advanced and the user can retry

### Requirement: Only PTI mail is read
Every mailbox search SHALL be restricted to sender `pticare@pti.com.vn`, the app SHALL fetch only messages returned by that search, and SHALL discard a message whose From address is not exactly that. The app SHALL NOT fetch attachments or open links from a message.

#### Scenario: pti-email-updates.read.query
- **WHEN** a check runs
- **THEN** every message list request has a query starting with `from:pticare@pti.com.vn`

#### Scenario: pti-email-updates.read.spoofed-sender
- **GIVEN** a returned message whose From is `pticare@pti.com.vn.example.org`
- **WHEN** it is processed
- **THEN** it is discarded and nothing changes

### Requirement: Minimal storage
The app SHALL store only the message id, thread id, notice type, claim number, dates, insured name, amounts, matched claim id and read mark. It SHALL NOT store message bodies, bank account numbers or links.

#### Scenario: pti-email-updates.storage.minimal
- **GIVEN** a settlement notice containing a bank account number was processed
- **WHEN** all browser storage and a backup file are inspected
- **THEN** the account number from the email and the body text appear nowhere in the stored update

### Requirement: Apply notices to claims
The app SHALL update a claim only when exactly one submitted, unarchived claim matches the notice. A receipt notice SHALL record the PTI claim number and a timeline event without changing status. A settlement notice SHALL set `approved` when paid equals the claim total and `partially_approved` when paid is lower. The app SHALL NOT set `paid`.

#### Scenario: pti-email-updates.apply.received
- **GIVEN** one submitted claim of the insured person with the incident date as treatment date
- **WHEN** a receipt notice is processed
- **THEN** the claim stores the PTI claim number, stays `submitted` and gets one timeline event

#### Scenario: pti-email-updates.apply.approved
- **GIVEN** a submitted claim of 500000 with that PTI claim number
- **WHEN** a settlement notice paying 500000 is processed
- **THEN** the claim is `approved` with approved amount 500000

#### Scenario: pti-email-updates.apply.partial
- **GIVEN** a submitted claim of 500000 with that PTI claim number
- **WHEN** a settlement notice paying 400000 is processed
- **THEN** the claim is `partially_approved` with approved amount 400000 and a reason pointing to the email

#### Scenario: pti-email-updates.apply.ambiguous
- **GIVEN** two claims match a notice
- **WHEN** it is processed
- **THEN** no claim changes and the notice is listed for the user to assign or dismiss

#### Scenario: pti-email-updates.apply.unknown
- **WHEN** a PTI message is not a recognised notice or lacks a required field
- **THEN** no claim changes and the user is told PTI sent a message, with a link to open it in Gmail

#### Scenario: pti-email-updates.apply.once
- **GIVEN** a notice was already processed
- **WHEN** a later check returns it again
- **THEN** nothing changes and no new notification appears

### Requirement: Notify the user
New updates SHALL appear on the home page, mark the affected claim, and set the app badge where supported, until the user has seen them.

#### Scenario: pti-email-updates.notify.new
- **GIVEN** a check changed one claim
- **WHEN** the home page renders
- **THEN** it names the claim and its new status and opens the claim on tap

#### Scenario: pti-email-updates.notify.seen
- **WHEN** the user opens the claim
- **THEN** the mark for that update is cleared
