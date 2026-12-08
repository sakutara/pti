# Tasks — claim-status-reapply

Cổng 2026-12-08: chủ dự án nhận cả 6 đề xuất (Q1 ghi chú yêu cầu không bắt buộc; Q2 kết quả đã sửa không để vết trên
timeline; Q3 chỉ hồ sơ bị từ chối mới mở lại; Q4 nộp lại gửi cả bộ; Q5 bổ sung sửa được trường bước Kiểm tra trừ loại
hồ sơ và người được BH; Q6 `scan-first-claims` đã archive). Hợp đồng hàm: `design.md` mục Contracts. Không có motion.

## 1. Domain và chuỗi giao diện

- [x] 1.1 Chuyển `rejected → draft`, `submissionKind`, trường `supplementText`
  - Scenarios: claim-tracking.status.invalid-transition, claim-tracking.reapply.only-rejected, claim-tracking.status.need-info-empty
  - Files: src/domain/claim-status.ts, src/domain/claim-types.ts, src/data/claims-repo.ts, tests/unit/claim-status.test.ts
  - Test: npx vitest run tests/unit/claim-status.test.ts && npx tsc -b
  - Depends: —
  - UI: —
  - Done when: `rejected` chỉ sang `draft` (test "rejected is final" đổi theo); `submissionKind` đúng contract; `validateOutcome('need_info', …, null)` là null; `Claim.supplementText` có, `createDraft` ghi null (chỉ sửa đúng dòng đó trong claims-repo)
- [x] 1.2 `UNDOABLE` và `undoTarget`
  - Scenarios: claim-tracking.correct.rejected-to-approved, claim-tracking.correct.restore-request, claim-tracking.correct.paid, claim-tracking.correct.not-submission
  - Files: src/domain/claim-status.ts, tests/unit/claim-status.test.ts
  - Test: npx vitest run tests/unit/claim-status.test.ts
  - Depends: 1.1
  - UI: —
  - Done when: đúng contract, gồm: rejected←submitted, rejected←need_info khôi phục note, paid←partially_approved khôi phục amount và note, run có sự kiện bản gốc, thiếu sự kiện hoặc `submitted` → null
- [x] 1.3 Email: tiền tố "[Nộp lại] " và mục "Thông tin bổ sung:"
  - Scenarios: claim-submission.supplement.subject, claim-submission.supplement.first-ignores-text, claim-tracking.reapply.send
  - Files: src/domain/email.ts, tests/unit/email.test.ts
  - Test: npx vitest run tests/unit/email.test.ts
  - Depends: 1.1
  - UI: —
  - Done when: tiêu đề và dòng 3 theo `submissionKind`; văn bản (khác rỗng, kind khác `first`) nằm ngay sau dòng 3, còn trong thân mailto khi bị rút gọn; `supplementText` thiếu đọc như null
- [x] 1.4 Toàn bộ chuỗi tiếng Việt mới (một lần, để các task sau không đụng `vi.ts`)
  - Scenarios: app-shell.i18n.no-missing-keys
  - Files: src/i18n/vi.ts, tests/unit/i18n.test.tsx
  - Test: npx vitest run tests/unit/i18n.test.tsx
  - Depends: —
  - UI: ui.md W1, W2
  - Done when: có các key
    `claim.detail.rejectReason` "Lý do từ chối"; `claim.detail.request` "PTI yêu cầu bổ sung"; `claim.detail.reapply` "Sửa và nộp lại";
    `claim.undo.action` "Sửa kết quả"; `claim.undo.confirm` "Hoàn tác \"{current}\", quay về \"{previous}\"?"; `claim.undo.yes` "Hoàn tác";
    `claim.outcome.request` "Nội dung PTI yêu cầu bổ sung (không bắt buộc)"; `claim.supplement.label` "Thông tin bổ sung (gửi kèm trong email)";
    `claim.supplement.typeLocked` "Loại hồ sơ không đổi được khi bổ sung."; `claim.supplement.longText` "Văn bản dài, nên gửi qua Gmail";
    `claim.review.reapplyNote` "Nộp lại: gửi đầy đủ giấy yêu cầu và chứng từ."; `claim.reapply.noteEvent` "Mở lại để nộp lại";
    `error.undoUnavailable` "Không hoàn tác được kết quả này."; `error.claimSent` "Hồ sơ đã từng gửi nên không xóa được.";
    đổi `claim.review.noNewPhotos` thành "Thêm ảnh mới hoặc viết thông tin bổ sung"; đổi `claim.needInfoNote` thành
    "Hồ sơ đang cần bổ sung: sửa được thông tin (trừ loại hồ sơ) và thêm chứng từ, trạng thái giữ nguyên."
- [x] 1.5 Quá hạn đếm từ ngày muộn hơn giữa lần gửi gần nhất và ngày nộp bản gốc
  - Scenarios: claim-tracking.overdue.resubmitted-originals, claim-tracking.overdue.originals-pending, claim-tracking.overdue.mark
  - Files: src/domain/working-days.ts, tests/unit/working-days.test.ts
  - Test: npx vitest run tests/unit/working-days.test.ts
  - Depends: —
  - UI: —
  - Done when: hồ sơ cần bản gốc: chưa có `originalsSubmittedAt` → không quá hạn; có → đếm từ `max(submittedAt, originalsSubmittedAt)`; hồ sơ không cần bản gốc không đổi

## 2. Dữ liệu

- [x] 2.1 `undoOutcome`
  - Scenarios: claim-tracking.correct.rejected-to-approved, claim-tracking.correct.restore-request, claim-tracking.correct.paid, claim-tracking.correct.offline, claim-tracking.correct.resync
  - Files: src/data/claims-repo.ts, tests/unit/claims-repo.test.ts
  - Test: npx vitest run tests/unit/claims-repo.test.ts
  - Depends: 1.2, 1.4, 2.2
  - UI: —
  - Done when: một transaction: sự kiện `deleted: 1`, claim về trạng thái trước với amount/reason khôi phục, op `claim.upsert` và `claimEvent.upsert`; lỗi `error.claimNotFound`, `error.undoUnavailable`
- [x] 2.2 `reopenClaim` và chặn xóa hồ sơ đã từng gửi
  - Scenarios: claim-tracking.reapply.reopen, claim-tracking.reapply.only-rejected, claim-tracking.reapply.no-delete, claim-tracking.reapply.offline, claim-tracking.reapply.resync
  - Files: src/data/claims-repo.ts, src/data/files-repo.ts, tests/unit/claims-repo.test.ts
  - Test: npx vitest run tests/unit/claims-repo.test.ts
  - Depends: 1.4, 2.3
  - UI: —
  - Done when: chỉ từ `rejected` → `draft`, `wizardStep` 2, giữ `rejectionReason`/`submittedAt`/`lastSubmittedFileIds`/`originalsSubmittedAt`, tạo helper `discardBundle` (design.md Decision 5: xóa mềm file bundle, op `file.delete` mỗi file, `bundleFileIds` = [], cùng transaction) và gọi trong `reopenClaim`, sự kiện `draft` note `claim.reapply.noteEvent`; `deleteDraft` với `submittedAt` khác null trả `{ status: 'error.claimSent' }`
- [x] 2.3 `updateClaim` cho `need_info`; `supplementText` trong `ClaimPatch` và `StatusFields`
  - Scenarios: claim-submission.supplement.fields, claim-submission.supplement.offline, claim-submission.supplement.resync, claim-tracking.status.need-info-request
  - Files: src/data/claims-repo.ts, tests/unit/claims-repo.test.ts
  - Test: npx vitest run tests/unit/claims-repo.test.ts
  - Depends: 1.1
  - UI: —
  - Done when: draft/ready sửa mọi trường; `need_info` sửa mọi trường trừ `type` (patch có `type` khác giá trị hiện tại → `error.claimLocked`), trạng thái giữ nguyên; trạng thái khác vẫn khóa; `personId` không nằm trong `ClaimPatch`
- [x] 2.4 Khi ghi `submitted`: note là văn bản bổ sung, xóa trường tạm
  - Scenarios: claim-tracking.reapply.after-send, claim-submission.supplement.text-only
  - Files: src/data/send-claim.ts, tests/unit/send-claim.test.ts
  - Test: npx vitest run tests/unit/send-claim.test.ts
  - Depends: 2.3
  - UI: —
  - Done when: cả ba đường (Gmail, `markSubmittedAfterSend`, mailto) ghi `supplementText`, `rejectionReason`, `approvedAmount` = null, `submittedAt` mới, note sự kiện = văn bản đã trim hoặc ''
- [x] 2.5 Bổ sung chỉ bằng văn bản: bundle một tệp giấy yêu cầu
  - Scenarios: claim-submission.supplement.text-only, claim-submission.supplement.nothing-new, claim-submission.supplement.bundle, claim-tracking.reapply.send
  - Files: src/data/send-claim.ts, tests/unit/send-claim.test.ts
  - Test: npx vitest run tests/unit/send-claim.test.ts
  - Depends: 2.4, 1.3
  - UI: —
  - Done when: `need_info` không ảnh mới + có văn bản → không gọi `buildAttachments`, `bundleFileIds` = [giấy yêu cầu]; không ảnh, không văn bản → `build.noNewPhotos`, không ghi gì; `loadBundleFiles` trả được bundle 1 tệp; `composeClaimEmail` chỉ liệt kê tên tệp thật sự đính kèm; nộp lại (draft) vẫn đủ mọi chứng từ
- [x] 2.6 Không gửi lại tệp của lần nộp trước (SA đã chốt: design.md Decision 5)
  - Scenarios: claim-submission.supplement.rebuild-first, claim-submission.supplement.stale-after-edit, claim-submission.supplement.text-keeps-files, claim-submission.supplement.undo-clears, claim-tracking.reapply.files-and-originals
  - Files: src/data/claims-repo.ts, src/data/files-repo.ts, tests/unit/claims-repo.test.ts
  - Test: npx vitest run tests/unit/claims-repo.test.ts
  - Depends: 2.1, 2.5
  - UI: —
  - Done when: dùng lại helper `discardBundle` đã tạo ở 2.2 (`reopenClaim` đã gọi), chạy trong cùng transaction khi: `setStatus` sang `need_info`; `undoOutcome` về `need_info`; trong `need_info`: `updateClaim` đổi trường thật (trừ `wizardStep`, `supplementText`), `attachDocuments`, `detachDocuments`. Chỉ đổi `supplementText` không xóa bundle

- [x] 2.7 Sửa chứng từ trong `need_info` cũng bỏ tệp đã dựng
  - Scenarios: claim-submission.supplement.stale-after-edit
  - Files: src/data/documents-repo.ts, tests/unit/documents-repo.test.ts
  - Test: npx vitest run tests/unit/documents-repo.test.ts
  - Depends: 2.6
  - UI: —
  - Done when: với hồ sơ `need_info`, mọi thay đổi thật trên chứng từ đã gắn (sửa trường, xác nhận số tiền, kết quả đọc, gộp trang, xóa) gọi `discardBundle` trong cùng transaction (spec "Stale files discarded"); không đổi giá trị thì giữ tệp; trạng thái khác không đổi

## 3. Trang chi tiết hồ sơ

- [x] 3.1 Ghi và hiện nội dung PTI yêu cầu; hộp lý do từ chối
  - Scenarios: claim-tracking.status.need-info-request, claim-tracking.status.need-info-empty
  - Files: src/ui/OutcomeForm.tsx, src/pages/ClaimsPage.tsx, tests/unit/claims-page.test.tsx
  - Test: npx vitest run tests/unit/claims-page.test.tsx
  - Depends: 1.4
  - UI: ui.md W1
  - Done when: chọn "Cần bổ sung" có ô ghi chú không bắt buộc, lưu vào `rejectionReason` và note; chi tiết hiện hộp "PTI yêu cầu bổ sung" (`need_info`) hoặc "Lý do từ chối" (`rejected`), ẩn khi null
- [x] 3.2 `OutcomeUndo`: "Sửa kết quả" có xác nhận
  - Scenarios: claim-tracking.correct.rejected-to-approved, claim-tracking.correct.not-submission, claim-tracking.correct.confirm
  - Files: src/ui/OutcomeUndo.tsx, src/pages/ClaimsPage.tsx, tests/unit/claims-page.test.tsx
  - Test: npx vitest run tests/unit/claims-page.test.tsx
  - Depends: 2.1, 3.1
  - UI: ui.md W1, W1a, W1b, W1c, W1d
  - Done when: nút chỉ hiện khi `undoTarget` khác null; nhóm xác nhận `aria-label` "Sửa kết quả"; thứ tự focus theo ui.md (sau hoàn tác vào `#outcome-status`); bận thì khóa nút; lỗi `role=alert`; icon `undo` (đã có `src/icons/undo.svg`, không sửa)
- [x] 3.3 "Sửa và nộp lại" và ẩn xóa
  - Scenarios: claim-tracking.reapply.reopen, claim-tracking.reapply.only-rejected, claim-tracking.reapply.no-delete
  - Files: src/pages/ClaimsPage.tsx, tests/unit/claims-page.test.tsx
  - Test: npx vitest run tests/unit/claims-page.test.tsx
  - Depends: 2.2, 3.2
  - UI: ui.md W1
  - Done when: chỉ `rejected` có nút (icon `claim-add`), bấm gọi `reopenClaim` rồi mở `#/claims/:id/edit`; hồ sơ nháp có `submittedAt` không có nút xóa

## 4. Wizard

- [x] 4.1 Access `supplement`: sửa trường khi bổ sung, không đọc đè
  - Scenarios: claim-submission.supplement.fields, claim-submission.supplement.no-reread
  - Files: src/pages/ClaimWizard.tsx, src/ui/wizard/StepCheck.tsx, src/ui/wizard/StepReading.tsx, tests/unit/claim-wizard.test.tsx
  - Test: npx vitest run tests/unit/claim-wizard.test.tsx
  - Depends: 2.3, 1.4
  - UI: ui.md W2
  - Done when: `Access = 'full' | 'supplement' | 'none'`; `need_info` sửa được trường bước Kiểm tra, loại hồ sơ khóa kèm `claim.supplement.typeLocked`; bước 0 vẫn thêm ảnh; bước Đọc và nút "đọc lại" không ghi đè trường (test cũ "treatment fields stay read-only" đổi theo)
- [x] 4.2 `SupplementPanel` ở đầu bước Kiểm tra
  - Scenarios: claim-tracking.reapply.reopen, claim-submission.supplement.long-text, claim-submission.supplement.offline
  - Files: src/ui/wizard/SupplementPanel.tsx, src/ui/wizard/StepCheck.tsx, tests/unit/supplement-panel.test.tsx
  - Test: npx vitest run tests/unit/supplement-panel.test.tsx tests/unit/claim-wizard.test.tsx
  - Depends: 4.1
  - UI: ui.md W2, W2a
  - Done when: hiện khi `submissionKind !== 'first'`; hộp lý do/yêu cầu (ẩn khi null); textarea có label, 4 dòng, đứng trước trường đầu tiên, lưu khi blur bằng `updateClaim`; bấm dựng tệp ngay sau khi gõ vẫn thấy văn bản; gợi ý khi > 1000 ký tự
- [x] 4.3 Thông báo ở bước dựng tệp
  - Scenarios: claim-submission.supplement.nothing-new, claim-tracking.reapply.review-note
  - Files: src/ui/wizard/StepReview.tsx, tests/unit/send-steps.test.tsx
  - Test: npx vitest run tests/unit/send-steps.test.tsx
  - Depends: 2.5, 1.4
  - UI: ui.md W2b, W2c
  - Done when: dựng khi không có gì mới hiện cảnh báo "Thêm ảnh mới hoặc viết thông tin bổ sung"; hồ sơ nộp lại hiện ghi chú nộp lại

## 5. E2E

- [x] 5.1 E2E sửa kết quả ghi nhầm
  - Scenarios: claim-tracking.correct.rejected-to-approved, claim-tracking.correct.layout.narrow, claim-tracking.correct.layout.wide
  - Files: tests/e2e/claims.spec.ts
  - Test: npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 3.3
  - UI: ui.md W1
  - Done when: Từ chối → Sửa kết quả → Chấp nhận, timeline không có "Từ chối"; kiểm ở 360 và 1280 px
- [x] 5.2 E2E bổ sung bằng văn bản và nộp lại
  - Scenarios: claim-submission.supplement.text-only, claim-submission.supplement.rebuild-first, claim-tracking.reapply.reopen, claim-tracking.reapply.send, claim-tracking.reapply.after-send, claim-submission.supplement.layout.narrow, claim-submission.supplement.layout.wide, claim-tracking.reapply.layout.narrow, claim-tracking.reapply.layout.wide
  - Files: tests/e2e/claims.spec.ts
  - Test: npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 2.6, 4.2, 4.3, 5.1
  - UI: ui.md W2, W2a, W2b, W2c
  - Done when: need_info có nội dung → viết văn bản, không ảnh → dựng → gửi mailto → `submitted`; rejected → Sửa và nộp lại → thấy lý do → gửi → tiêu đề "[Nộp lại] "; panel kiểm ở 360 và 1280 px
