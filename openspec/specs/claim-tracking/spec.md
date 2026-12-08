# claim-tracking Specification

## Purpose
Theo dõi trạng thái, kết quả, dòng thời gian và hồ sơ quá hạn phản hồi.

## Requirements

### Requirement: Status updates
The claim detail SHALL let the user record the outcome reported by email, allowing only the transitions submitted → need_info | approved | partially_approved | rejected, need_info → submitted (through supplementary submission) | rejected, approved | partially_approved → paid, and rejected → draft (only through reopening for resubmission), and SHALL require an approved amount not greater than the total for approved and partially approved, and a reason for partially approved and rejected.

#### Scenario: claim-tracking.status.partial
- **GIVEN** a submitted claim with total 750000
- **WHEN** the user records partially approved with amount 500000 and reason "Thuốc bổ không được chi trả"
- **THEN** status is `partially_approved`, `approvedAmount` is 500000, `rejectionReason` is stored and a `claimEvents` entry is added

#### Scenario: claim-tracking.status.amount-too-high
- **WHEN** the user records approved with amount 800000 for a total of 750000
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

### Requirement: Timeline
The claim detail SHALL show every `claimEvents` entry oldest first with date, status label, note and amount, and SHALL show the claimed total, the approved amount and the difference once an outcome exists.

#### Scenario: claim-tracking.timeline.order
- **GIVEN** events ready (20/11), submitted (21/11), need_info (28/11)
- **WHEN** the detail renders
- **THEN** the timeline lists them in that order with their dates

#### Scenario: claim-tracking.timeline.amounts
- **GIVEN** total 750000 and approved amount 500000
- **WHEN** the detail renders
- **THEN** it shows "Yêu cầu 750.000 đ", "Được duyệt 500.000 đ", "Chênh lệch 250.000 đ"

#### Scenario: claim-tracking.layout.narrow
- **WHEN** the viewport is 360 px wide
- **THEN** the summary, actions and timeline are stacked in one column

#### Scenario: claim-tracking.layout.wide
- **WHEN** the viewport is 1280 px wide
- **THEN** the claim list is a left pane and the selected claim's detail with its timeline is the right pane

### Requirement: Overdue reply hint
A claim in `submitted` SHALL be marked overdue in the list and detail when more working days (Monday–Friday) have passed than the insurer's reply time for its total (7 below 20,000,000, 15 up to 100,000,000, 20 above), counted from the latest submission, or for claims that need originals from the later of the latest submission and the day the originals were handed in (no count before the originals are handed in).

#### Scenario: claim-tracking.overdue.mark
- **GIVEN** a claim of 750000 submitted on Monday 2026-11-02
- **WHEN** today is Thursday 2026-11-12 (8 working days later)
- **THEN** the claim is marked "Quá thời hạn phản hồi 7 ngày làm việc"

#### Scenario: claim-tracking.overdue.not-yet
- **GIVEN** a claim of 750000 submitted on Monday 2026-11-02
- **WHEN** today is Wednesday 2026-11-11 (7 working days later)
- **THEN** the claim is not marked overdue

#### Scenario: claim-tracking.overdue.large
- **GIVEN** a claim of 25000000 submitted on Monday 2026-11-02
- **WHEN** today is 2026-11-23 (15 working days later)
- **THEN** it is not overdue, and on 2026-11-24 it is

#### Scenario: claim-tracking.overdue.originals-pending
- **GIVEN** a submitted inpatient claim without `originalsSubmittedAt`
- **WHEN** 30 working days have passed
- **THEN** it is not marked overdue and shows "Chưa nộp bản gốc"

#### Scenario: claim-tracking.overdue.resubmitted-originals
- **GIVEN** an inpatient claim of 750000 whose originals were handed in on 2026-10-01, reopened after rejection and sent again on Monday 2026-11-02
- **WHEN** today is Wednesday 2026-11-11
- **THEN** it is not marked overdue (counted from 2026-11-02), no "Chưa nộp bản gốc" is shown, and on 2026-11-12 it is overdue

### Requirement: Insurer request note
When recording need_info the user MAY enter what the insurer asked for; it SHALL be stored as the claim's `rejectionReason` and the event note, and the claim detail and the check step SHALL show it.

#### Scenario: claim-tracking.status.need-info-request
- **GIVEN** a submitted claim
- **WHEN** the user records need_info with "Bổ sung giấy ra viện có dấu đỏ"
- **THEN** status is `need_info`, `rejectionReason` and the event note are that text, and the detail shows "PTI yêu cầu bổ sung: Bổ sung giấy ra viện có dấu đỏ"

#### Scenario: claim-tracking.status.need-info-empty
- **WHEN** the user records need_info with an empty note
- **THEN** it is saved with `rejectionReason` null and no request box is shown

### Requirement: Outcome correction
The claim detail SHALL let the user undo the latest recorded outcome (need_info, approved, partially_approved, rejected or paid) after confirmation: the claim SHALL return to the status it had before that outcome, the outcome's event SHALL be soft-deleted, the approved amount and reason SHALL be restored from the event that entered the previous status (or cleared), and claim and event ops SHALL be queued in the same transaction. A submission SHALL NOT be undoable.

#### Scenario: claim-tracking.correct.rejected-to-approved
- **GIVEN** a submitted claim with total 750000 that the user recorded as rejected by mistake
- **WHEN** the user taps "Sửa kết quả", confirms, then records approved with amount 750000
- **THEN** status is `approved`, `rejectionReason` is null, the timeline shows submitted then approved and no rejected entry

#### Scenario: claim-tracking.correct.restore-request
- **GIVEN** a claim recorded need_info with "Bổ sung giấy ra viện" and then rejected
- **WHEN** the user undoes the rejection
- **THEN** status is `need_info` and `rejectionReason` is "Bổ sung giấy ra viện"

#### Scenario: claim-tracking.correct.paid
- **GIVEN** a claim partially approved with 500000 and reason "Thuốc bổ", then recorded paid
- **WHEN** the user undoes paid
- **THEN** status is `partially_approved` with `approvedAmount` 500000 and reason "Thuốc bổ"

#### Scenario: claim-tracking.correct.not-submission
- **GIVEN** a claim in `submitted`
- **WHEN** the detail renders
- **THEN** no "Sửa kết quả" action is offered

#### Scenario: claim-tracking.correct.offline
- **GIVEN** the device is offline
- **WHEN** the user undoes an outcome
- **THEN** the claim and the soft-deleted event are stored and a `claim.upsert` and a `claimEvent.upsert` op are queued in the same transaction

#### Scenario: claim-tracking.correct.confirm
- **GIVEN** a rejected claim
- **WHEN** the user taps "Sửa kết quả" and then "Hủy"
- **THEN** nothing is written, the status stays `rejected` and focus returns to "Sửa kết quả"

#### Scenario: claim-tracking.correct.resync
- **GIVEN** an outcome was undone offline
- **WHEN** the device comes back online
- **THEN** the `claim.upsert` and `claimEvent.upsert` ops are flushed and the outbox is empty

#### Scenario: claim-tracking.correct.layout.narrow
- **WHEN** the viewport is 360 px wide and the user opens the undo confirmation
- **THEN** the actions and both confirm buttons are visible without horizontal scrolling

#### Scenario: claim-tracking.correct.layout.wide
- **WHEN** the viewport is 1280 px wide
- **THEN** the actions and the confirmation are in the detail pane next to the claim list

### Requirement: Reapply after rejection
A rejected claim SHALL offer "Sửa và nộp lại", which moves it to `draft` at the check step with all fields and documents editable and the rejection reason shown at the top of the check step. The reopened claim SHALL then go through building and sending as a full submission with the subject prefixed "[Nộp lại] " and the user's explanation text, if any, in the email body. A reopened claim SHALL NOT be deletable.

#### Scenario: claim-tracking.reapply.reopen
- **GIVEN** a claim rejected with reason "Thiếu chỉ định xét nghiệm"
- **WHEN** the user taps "Sửa và nộp lại"
- **THEN** status is `draft`, the wizard opens at the check step showing "Lý do từ chối: Thiếu chỉ định xét nghiệm", and a draft event with note "Mở lại để nộp lại" is added

#### Scenario: claim-tracking.reapply.send
- **GIVEN** a reopened claim with 3 documents and explanation "Đã bổ sung chỉ định"
- **WHEN** the files are built and the email is composed
- **THEN** the subject starts with "[Nộp lại] HS YCBT – ", the body contains "Thông tin bổ sung:" and "Đã bổ sung chỉ định", and the document PDF has all 3 documents

#### Scenario: claim-tracking.reapply.after-send
- **WHEN** a reopened claim is sent
- **THEN** status is `submitted`, `submittedAt` is the new send time, `rejectionReason` and `supplementText` are null and the submitted event note is the explanation

#### Scenario: claim-tracking.reapply.no-delete
- **GIVEN** a reopened claim in `draft`
- **WHEN** the detail renders
- **THEN** no delete action is offered and a repo delete returns `error.claimSent`

#### Scenario: claim-tracking.reapply.files-and-originals
- **GIVEN** a rejected inpatient claim with built files and `originalsSubmittedAt` set
- **WHEN** the user reopens it
- **THEN** `bundleFileIds` is empty, the previous files are soft-deleted and `originalsSubmittedAt` is unchanged

#### Scenario: claim-tracking.reapply.only-rejected
- **GIVEN** a claim in `partially_approved`
- **WHEN** the detail renders
- **THEN** no "Sửa và nộp lại" action is offered and a repo reopen returns `error.statusTransitionInvalid`

#### Scenario: claim-tracking.reapply.review-note
- **GIVEN** a reopened claim
- **WHEN** the check step renders
- **THEN** the review shows "Nộp lại: gửi đầy đủ giấy yêu cầu và chứng từ."

#### Scenario: claim-tracking.reapply.offline
- **GIVEN** the device is offline
- **WHEN** the user reopens a rejected claim
- **THEN** the claim and the draft event are stored and their outbox ops are queued in the same transaction

#### Scenario: claim-tracking.reapply.resync
- **GIVEN** a claim was reopened offline
- **WHEN** the device comes back online
- **THEN** its ops are flushed and the outbox is empty

#### Scenario: claim-tracking.reapply.layout.narrow
- **WHEN** the viewport is 360 px wide and a reopened claim is at the check step
- **THEN** the reason box and the supplement text come before the first field without horizontal scrolling

#### Scenario: claim-tracking.reapply.layout.wide
- **WHEN** the viewport is 1280 px wide
- **THEN** the reason box and the supplement text are inside the wizard content column
