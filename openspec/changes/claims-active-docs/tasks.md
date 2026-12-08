# Tasks — claims-active-docs

Quy ước chung cho mọi task:
- Chuỗi giao diện chỉ thêm ở 1.1; task sau dùng key đã có (thiếu key thì thêm vào `vi.ts` và báo TL).
- Test đặt tên bằng scenario id. Không có motion (ui.md): không thêm animation.
- Đường xóa dữ liệu (2.x, 3.2, 4.x, 5.x, 6.4, 8.x): test phải khẳng định cả thứ bị xóa **và** thứ phải còn nguyên
  (bản ghi, bytes, op outbox).
- Đường dẫn `src/pages/`, `src/ui/`: ngoài lệnh Test còn chạy e2e ghi trong dòng Test.

## 1. Nền

- [x] 1.1 Thêm toàn bộ chuỗi mới và hai mã lỗi
  - Scenarios: app-shell.i18n.no-missing-keys
  - Files: src/i18n/vi.ts, tests/unit/i18n.test.tsx
  - Test: npx vitest run tests/unit/i18n.test.tsx
  - Depends: —
  - UI: W1–W7 (mọi câu chữ trong ngoặc kép)
  - Done when: có key cho chip "Đang hoạt động"/"Bị từ chối", "Đã lưu trữ", lưu trữ/xóa hồ sơ và câu xác nhận, trình xem, xác nhận gỡ, hộp dọn, dòng lần dọn, bộ chọn trang PDF, `error.claimArchived`, `error.claimNotCompleted`; chưa xóa key cũ

- [x] 1.2 `isCompleted` và hai trường lưu trữ của `Claim`
  - Scenarios: claim-tracking.archive.not-completed, claim-tracking.delete-completed.not-completed
  - Files: src/domain/claim-status.ts, src/domain/claim-types.ts, src/data/claims-repo.ts, tests/unit/claim-status.test.ts
  - Test: npx vitest run tests/unit/claim-status.test.ts
  - Depends: —
  - UI: —
  - Done when: `isCompleted` đúng chỉ với `paid`, `rejected`; `createDraft` ghi `archivedAt: null`, `archivedDocuments: []`; mọi chỗ đọc coi trường thiếu là `null`/`[]`

- [x] 1.3 Nhóm trạng thái, đếm Trang chủ, số duyệt mặc định, khóa hồ sơ đã lưu trữ
  - Scenarios: claims.list.filter, claims.list.default-active, claims.list.done, claims.list.rejected, claim-tracking.status.approved-repo-default, claim-tracking.status.invalid-transition, claim-tracking.status.offline, claim-tracking.status.resync, claim-tracking.archive.read-only, app-shell.home.summary, app-shell.home.overdue
  - Files: src/data/claims-repo.ts, src/data/claims-summary.ts, tests/unit/claims-repo.test.ts, tests/unit/home.test.tsx
  - Test: npx vitest run tests/unit/claims-repo.test.ts tests/unit/home.test.tsx
  - Depends: 1.2
  - UI: —
  - Done when: `STATUS_GROUPS` đúng contract; `countOpenClaims` đếm `inProgress`; `setStatus('approved')` thiếu số thì lấy `totalClaimed` (cả `event.amount`); `reopenClaim`, `undoOutcome`, `setStatus` trên hồ sơ có `archivedAt` trả `error.claimArchived` và không ghi gì

## 2. Xóa giải phóng bytes

- [x] 2.1 `purgeFiles` và các đường xóa tệp dùng nó
  - Scenarios: document-library.purge.tombstone, document-library.cleanup.card-files
  - Files: src/data/files-repo.ts, src/data/documents-repo.ts, tests/unit/files-repo.test.ts, tests/unit/documents-repo.test.ts
  - Test: npx vitest run tests/unit/files-repo.test.ts tests/unit/documents-repo.test.ts
  - Depends: —
  - UI: —
  - Done when: `purgeFiles` đặt `deleted: 1`, blob rỗng, `bytes: 0`, `updatedAt: t`, xếp `file.delete`; **bỏ qua** tệp `ownerType 'person'`; `discardBundle`, `storeClaimBundle` (bỏ bản cũ), `softDelete` chứng từ, `softDeleteFile` (tệp không phải person) dùng nó; ảnh thẻ cũ đã xóa mềm giữ nguyên bytes

- [ ] 2.2 Sao lưu với bia mộ
  - Scenarios: document-library.purge.backup-roundtrip, document-library.purge.no-resurrect
  - Files: src/data/backup.ts, tests/unit/backup-documents.test.ts
  - Test: npx vitest run tests/unit/backup-documents.test.ts tests/unit/backup.test.ts
  - Depends: 2.1
  - UI: —
  - Done when: xuất/nhập bia mộ 0 byte thành công trên máy trống; nhập bản sao lưu cũ hơn lần xóa không làm sống lại chứng từ hay bytes (sửa `backup.ts` chỉ khi test đỏ)

## 3. Repo theo hồ sơ

- [x] 3.1 `addClaimFiles` (ghi `claimId` cùng transaction)
  - Scenarios: document-library.add.capture, document-library.add.upload-many, document-library.add.einvoice-pdf, document-library.add.protected-pdf, document-library.add.unreadable, document-library.add.duplicate, document-library.add.other-claim, document-library.add.locked, document-library.add.offline, document-library.add.resync, document-library.edit.offline, document-library.edit.resync, document-ocr.queue.offline, document-ocr.queue.resync, document-ocr.queue.claim-pages
  - Files: src/data/claims-repo.ts, src/data/documents-repo.ts, tests/unit/claims-repo.test.ts, tests/unit/documents-repo.test.ts
  - Test: npx vitest run tests/unit/claims-repo.test.ts tests/unit/documents-repo.test.ts tests/unit/ocr-queue.test.ts
  - Depends: 1.3, 2.1
  - UI: —
  - Done when: đúng contract; kiểm khóa hồ sơ và ghi `claimId` trong cùng transaction với tệp; trùng sha256 chỉ tính trong hồ sơ; bytes đã dựng bị bỏ và tổng tính lại như `attachDocuments` hiện làm; `addFiles` vẫn export cho repo/test, hành vi cũ không đổi

- [x] 3.2 `removeClaimDocuments` và `deleteDraft` xóa chứng từ
  - Scenarios: document-library.remove.confirm, document-library.remove.need-info, document-library.remove.offline, document-library.remove.resync, document-library.remove.locked, document-library.remove.not-in-claim, claims.invoices.remove, claims.docs.detach, claims.list.delete-draft, claims.list.delete-draft-resync
  - Files: src/data/claims-repo.ts, tests/unit/claims-repo.test.ts
  - Test: npx vitest run tests/unit/claims-repo.test.ts
  - Depends: 3.1
  - UI: —
  - Done when: một transaction: chứng từ `deleted: 1` + `purgeFiles(doc.fileIds)` + op; không còn chứng từ `claimId` null sinh ra; id không thuộc hồ sơ hoặc hồ sơ khóa thì không ghi gì; `deleteDraft` vẫn từ chối hồ sơ không phải nháp và không đụng hồ sơ khác

- [x] 3.3 `pdfPageCount` và `readPdfPage`
  - Scenarios: document-library.view.pages, card-scan.pdf.text-layer, card-scan.pdf.refused
  - Files: src/lib/pdf-read.ts, tests/unit/pdf-read.test.ts
  - Test: npx vitest run tests/unit/pdf-read.test.ts
  - Depends: —
  - UI: —
  - Done when: đúng contract; `readPdfPage` trả số trang, cờ mật khẩu, dòng chữ **chỉ của trang n**

## 4. Lưu trữ và xóa hồ sơ đã hoàn thành

- [x] 4.1 `archiveClaim` và `claimStorage`
  - Scenarios: claim-tracking.archive.run, claim-tracking.archive.not-completed, claim-tracking.archive.twice, claim-tracking.archive.scope, claim-tracking.archive.read-only, claim-tracking.archive.old-backup, claim-tracking.archive.offline, claim-tracking.archive.resync
  - Files: src/data/claims-repo.ts, src/data/send-claim.ts, tests/unit/claims-archive.test.ts
  - Test: npx vitest run tests/unit/claims-archive.test.ts tests/unit/send-claim.test.ts
  - Depends: 3.2
  - UI: —
  - Done when: đúng design Decision 9; `unsavedKey` chuyển sang `claims-repo.ts` (export), `send-claim.ts` import (tránh vòng import) và khóa đó bị xóa khi lưu trữ; chưa hoàn thành hoặc đã lưu trữ thì không ghi gì; sự kiện và mọi trường khác giữ nguyên

- [x] 4.2 `deleteCompletedClaim`
  - Scenarios: claim-tracking.delete-completed.run, claim-tracking.delete-completed.archived, claim-tracking.delete-completed.not-completed, claim-tracking.delete-completed.scope, claim-tracking.delete-completed.offline, claim-tracking.delete-completed.resync
  - Files: src/data/claims-repo.ts, tests/unit/claims-archive.test.ts
  - Test: npx vitest run tests/unit/claims-archive.test.ts
  - Depends: 4.1
  - UI: —
  - Done when: đúng design Decision 10, một transaction; `draft`/`ready`/`submitted`/`need_info`/`approved`/`partially_approved` trả `error.claimNotCompleted` và không ghi gì

## 5. Tự dọn

- [ ] 5.1 Quy tắc "không dùng đến" và `planCleanup` (chỉ đọc)
  - Scenarios: document-library.cleanup.no-claim, document-library.cleanup.recent, document-library.cleanup.deleted-claim, document-library.cleanup.missing-claim, document-library.cleanup.live-claims, document-library.cleanup.built-file, document-library.cleanup.last-submitted, document-library.cleanup.card-reference, document-library.cleanup.shared-file, document-library.cleanup.dead-references
  - Files: src/data/document-cleanup.ts, tests/unit/document-cleanup.test.ts
  - Test: npx vitest run tests/unit/document-cleanup.test.ts
  - Depends: —
  - UI: —
  - Done when: mỗi nhánh có test riêng; `live-claims` chạy từng trạng thái draft, ready, need_info, submitted, đã lưu trữ; ngưỡng là **hơn** 24 giờ; tham chiếu chỉ tính từ hồ sơ/người `deleted 0`; `planCleanup` không ghi gì, đếm đúng số và bytes

- [ ] 5.2 `cleanupDocuments`: đồng ý, xóa, bytes cũ, nhật ký
  - Scenarios: document-library.cleanup.no-consent, document-library.cleanup.restore-no-consent, document-library.cleanup.owned-files-only, document-library.cleanup.card-files, document-library.cleanup.old-deleted-bytes, document-library.cleanup.rerun, document-library.cleanup.recheck, document-library.cleanup.offline, document-library.cleanup.resync, document-library.cleanup.notice-consent
  - Files: src/data/document-cleanup.ts, src/data/backup.ts, tests/unit/document-cleanup.test.ts
  - Test: npx vitest run tests/unit/document-cleanup.test.ts tests/unit/backup.test.ts
  - Depends: 2.1, 5.1
  - UI: —
  - Done when: không đồng ý thì không xóa chứng từ nào nhưng vẫn làm rỗng bytes tệp đã xóa trước đây (không op, không đổi `updatedAt`); không có đồng ý ngầm (kể cả máy mới) — chỉ `grantCleanupConsent` từ "Xóa ngay"; mỗi chứng từ một transaction, kiểm lại điều kiện bên trong (tham số test `deps.beforeEach(documentId)`); single-flight; mọi fixture "giữ" của 5.1 chạy qua `cleanupDocuments` vẫn nguyên; export thêm `grantCleanupConsent`, `getLastCleanup`, signal `cleanupRemoved: number | null`; `cleanup.consent`, `cleanup.last` nằm trong `DEVICE_ONLY_SETTINGS`

- [ ] 5.3 Chạy dọn khi mở và sau khôi phục; dòng lần dọn ở Tài khoản
  - Scenarios: document-library.cleanup.after-restore, document-library.cleanup.log
  - Files: src/main.tsx, src/ui/BackupSection.tsx, tests/unit/backup-section.test.tsx
  - Test: npx vitest run tests/unit/backup-section.test.tsx && npx tsc -b && npx playwright test tests/e2e/account.spec.ts --trace off
  - Depends: 5.2, 1.1
  - UI: W6
  - Done when: `main.tsx` gọi dọn lúc idle sau `createSyncEngine().start()`; sau `importBackup` thành công gọi dọn; lỗi dọn không làm khôi phục báo lỗi; `BackupSection` export `requestBackupFocus()` để cuộn tới phần Sao lưu khi mở

- [ ] 5.4 Hộp báo dọn ở Trang chủ
  - Scenarios: document-library.cleanup.notice-first, document-library.cleanup.notice-consent, document-library.cleanup.notice-backup
  - Files: src/ui/CleanupNotice.tsx, src/pages/HomePage.tsx, tests/unit/cleanup-notice.test.tsx
  - Test: npx vitest run tests/unit/cleanup-notice.test.tsx tests/unit/home.test.tsx && npx playwright test tests/e2e/shell.spec.ts --trace off
  - Depends: 5.3
  - UI: W5
  - Done when: chưa bấm "Xóa ngay" thì không xóa gì và hộp hiện lại mỗi lần mở; "Sao lưu trước" tới `#/account` phần Sao lưu; sau khi xóa thay bằng dòng `role=status` đóng được

## 6. Danh sách và chi tiết

- [x] 6.1 Năm chip, mặc định "Đang hoạt động", dấu "Đã lưu trữ", không bôi chọn
  - Scenarios: claims.list.default-active, claims.list.no-all, claims.list.filter, claims.list.done, claims.list.rejected, claims.list.archived-mark, claims.status-text.list, claims.list.delete-draft, claims.list.no-delete-submitted
  - Files: src/pages/ClaimsPage.tsx, tests/unit/claims-page.test.tsx
  - Test: npx vitest run tests/unit/claims-page.test.tsx && npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 1.1, 1.3
  - UI: W1, W1a, W1b, W1c
  - Done when: đúng W1; câu xác nhận xóa nháp không còn nói "trở về kho"

- [x] 6.2 "Được duyệt" hiện số chỉ đọc
  - Scenarios: claim-tracking.status.approved-auto, claim-tracking.status.partial, claim-tracking.status.amount-too-high
  - Files: src/ui/OutcomeForm.tsx, tests/unit/outcome-form.test.tsx, tests/unit/claims-page.test.tsx
  - Test: npx vitest run tests/unit/outcome-form.test.tsx tests/unit/claims-page.test.tsx && npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 1.1, 1.3
  - UI: W2
  - Done when: `approved` không có ô nhập, hiện "… (bằng tổng yêu cầu)"; `partially_approved` không đổi

- [ ] 6.3 Chi tiết: không bôi chọn và chế độ đã lưu trữ
  - Scenarios: claims.status-text.detail, claims.status-text.reason-selectable, claim-tracking.archive.detail, claim-tracking.archive.read-only
  - Files: src/pages/ClaimsPage.tsx, src/ui/Timeline.tsx, src/ui/OutcomeUndo.tsx, tests/unit/claims-page.test.tsx, tests/unit/timeline.test.tsx
  - Test: npx vitest run tests/unit/claims-page.test.tsx tests/unit/timeline.test.tsx && npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 6.1
  - UI: W2
  - Done when: hồ sơ đã lưu trữ hiện "Đã lưu trữ ngày …", bảng tóm tắt, không "Sửa và nộp lại"/"Sửa kết quả"/form kết quả

- [ ] 6.4 `ClaimEndActions`: Lưu trữ / Xóa hồ sơ có xác nhận
  - Scenarios: claim-tracking.archive.run, claim-tracking.archive.cancel, claim-tracking.archive.rejected-warning, claim-tracking.archive.not-completed, claim-tracking.archive.a11y, claim-tracking.delete-completed.run, claim-tracking.delete-completed.cancel, claim-tracking.delete-completed.not-completed
  - Files: src/ui/ClaimEndActions.tsx, src/pages/ClaimsPage.tsx, tests/unit/claim-end-actions.test.tsx
  - Test: npx vitest run tests/unit/claim-end-actions.test.tsx tests/unit/claims-page.test.tsx && npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 6.3, 4.2
  - UI: W2, W2d, W2e, W1d
  - Done when: không ghi gì trước khi bấm nút xác nhận; câu xác nhận có số chứng từ, dung lượng, "Không khôi phục được" và (từ chối) dòng không nộp lại; Hủy trả focus; xóa xong về `#/claims`

## 7. Trình xem

- [ ] 7.1 `DocumentViewer`
  - Scenarios: document-library.view.submitted, document-library.view.pages, document-library.view.close, document-library.view.read-only, document-library.view.offline, document-library.view.a11y
  - Files: src/ui/DocumentViewer.tsx, tests/unit/document-viewer.test.tsx
  - Test: npx vitest run tests/unit/document-viewer.test.tsx && npx tsc -b
  - Depends: 1.1, 3.3
  - UI: W3, W3a, W3b, W3c
  - Done when: `<dialog>` mở bằng `showModal`, lật mọi trang của mọi chứng từ, phím trái/phải, trang lỗi vẫn lật tiếp, trả focus cho `opener`

- [ ] 7.2 Ảnh thu nhỏ trong chi tiết hồ sơ mở trình xem
  - Scenarios: document-library.view.submitted, document-library.view.close
  - Files: src/pages/ClaimsPage.tsx, tests/unit/claims-page.test.tsx
  - Test: npx vitest run tests/unit/claims-page.test.tsx && npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 7.1, 6.4
  - UI: W2, W2a, W2b
  - Done when: hồ sơ chưa lưu trữ có lưới ảnh là `<button>` "Xem {tên}"; đã lưu trữ không có ảnh

## 8. Luồng trong hồ sơ

- [ ] 8.1 Thẻ trang: xác nhận gỡ, đọc lại, mở trình xem
  - Scenarios: document-library.remove.confirm, document-library.remove.a11y, claims.docs.remove-cancel, document-library.edit.category, document-ocr.queue.failure, document-ocr.queue.retry
  - Files: src/ui/wizard/ClaimPages.tsx, src/ui/ConfirmRemove.tsx, tests/unit/claim-pages.test.tsx, tests/unit/claim-wizard.test.tsx
  - Test: npx vitest run tests/unit/claim-pages.test.tsx tests/unit/claim-wizard.test.tsx && npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 3.2, 7.1
  - UI: W4, W4b
  - Done when: gỡ gọi `removeClaimDocuments` chỉ sau "Xóa"; "Hủy" không ghi gì (kể cả `onBeforeEdit`); trang lỗi có "Đọc lại" khi còn sửa được

- [ ] 8.2 Bước chụp dùng `addClaimFiles`
  - Scenarios: document-library.add.capture, document-library.add.duplicate
  - Files: src/ui/wizard/StepCapture.tsx, tests/unit/claim-wizard.test.tsx
  - Test: npx vitest run tests/unit/claim-wizard.test.tsx && npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 3.1
  - UI: W4a
  - Done when: không còn `addFiles` + `attachDocuments`; thông báo thêm/lỗi/trùng như trước

- [ ] 8.3 Dòng yêu cầu chứng từ: bỏ chọn từ kho, gỡ = xóa
  - Scenarios: claims.docs.outpatient, claims.docs.breakdown-optional, claims.docs.optical, claims.docs.attach, claims.docs.reuse, claims.docs.detach, claims.docs.remove-cancel, claims.docs.progress, claims.docs.a11y
  - Files: src/ui/RequirementRow.tsx, src/ui/wizard/StepDocuments.tsx, tests/unit/requirement-row.test.tsx, tests/unit/claim-wizard.test.tsx
  - Test: npx vitest run tests/unit/requirement-row.test.tsx tests/unit/claim-wizard.test.tsx && npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 8.1
  - UI: W4
  - Done when: không còn "Chọn từ kho"; mọi nút gỡ qua `ConfirmRemove`

- [ ] 8.4 Bước hóa đơn: bỏ chọn từ kho, xóa hóa đơn có xác nhận
  - Scenarios: claims.invoices.total, claims.invoices.unconfirmed, claims.invoices.remove, claims.invoices.pick, document-ocr.review.confirm, document-ocr.review.keep-manual
  - Files: src/ui/wizard/StepInvoices.tsx, tests/unit/claim-wizard.test.tsx
  - Test: npx vitest run tests/unit/claim-wizard.test.tsx && npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 8.1
  - UI: W4
  - Done when: thêm qua `addClaimFiles`; "Xóa hóa đơn" qua `ConfirmRemove`; không còn bộ chọn

- [ ] 8.5 Ngày hóa đơn, chọn số tiền gợi ý khác, dấu ảnh mờ trong hồ sơ
  - Scenarios: document-library.edit.invoice, document-library.edit.invalid-amount, document-library.edit.invoice-date, document-library.edit.suggested-amount, document-library.edit.low-resolution-mark, document-library.add.low-resolution, document-ocr.review.other-candidate
  - Files: src/ui/wizard/StepInvoices.tsx, src/ui/wizard/ClaimPages.tsx, tests/unit/claim-wizard.test.tsx, tests/unit/claim-pages.test.tsx
  - Test: npx vitest run tests/unit/claim-wizard.test.tsx tests/unit/claim-pages.test.tsx && npx playwright test tests/e2e/claims.spec.ts --trace off
  - Depends: 8.4
  - UI: ui.md W4 (Invoice row, badge "Ảnh có thể mờ"); W3 header badge
  - Done when: đúng design Decision 13; ngày lưu `docDate` qua `updateDocument`; gợi ý qua `confirmAmount(db, id, amount)`; nhãn ảnh mờ ở thẻ trang, dòng hóa đơn, dòng yêu cầu, trình xem; thông báo ảnh mờ ở cả ba nơi thêm; giữ các key `documents.*` đang dùng khi xóa `DocumentEditor`

- [ ] 8.6 Chuyển e2e đọc chứng từ sang luồng hồ sơ
  - Scenarios: document-ocr.model.offline-ready, document-ocr.pdf.text, document-ocr.review.layout.narrow, document-ocr.review.layout.wide
  - Files: tests/e2e/documents.spec.ts, tests/e2e/helpers.ts
  - Test: npx playwright test tests/e2e/documents.spec.ts --trace off
  - Depends: 8.5
  - UI: W4
  - Done when: bốn kịch bản chạy qua trình tạo hồ sơ, không dùng `#/documents` (khối `document-library.layout` giữ đến 9.1)

## 9. Bỏ kho và xuất hóa đơn cấp người

- [ ] 9.1 Bỏ route, lối tắt; dòng đếm Trang chủ không bôi chọn
  - Scenarios: document-library.add.no-page, claims.invoice.not-on-home, claims.invoice.old-route, app-shell.home.shortcuts, app-shell.home.summary, app-shell.home.no-account, claims.status-text.list
  - Files: src/routes.tsx, src/router.ts, src/pages/HomePage.tsx, tests/unit/home.test.tsx, tests/unit/router.test.ts, tests/e2e/documents.spec.ts
  - Test: npx vitest run tests/unit/home.test.tsx tests/unit/router.test.ts && npx playwright test tests/e2e/shell.spec.ts tests/e2e/documents.spec.ts --trace off
  - Depends: 8.6, 8.2, 8.3, 5.4
  - UI: W5
  - Done when: `#/documents`, `#/invoice-guide` về `#/`; ba lối tắt; "Hạng …" và dòng đếm `select-none`, tên chủ thẻ chọn được; e2e layout trang kho đã bỏ

- [ ] 9.2 Xóa file giao diện chết
  - Scenarios: claims.invoice.person-name, claims.invoice.copy, claims.invoice.missing-address, claims.invoice.offline
  - Files: src/pages/DocumentsPage.tsx, src/pages/InvoiceGuidePage.tsx, src/ui/DocumentEditor.tsx, src/ui/DocumentFilters.tsx, src/ui/AddDocumentBar.tsx, src/ui/DocumentPicker.tsx, src/ui/DocumentCard.tsx, tests/unit/documents-page.test.tsx, tests/unit/document-editor.test.tsx
  - Test: npx tsc -b && npx vitest run && npm run build
  - Depends: 9.1
  - UI: —
  - Done when: các file (trừ `DocumentCard.tsx`) và test của chúng bị xóa; `DocumentCard.tsx` chỉ còn `useLive`, `useFilePreview`, `documentName`, `categoryLabel`; test `InvoiceGuide` còn xanh (chủ yếu là xóa file, vượt 5 file là chấp nhận)

- [ ] 9.3 Xóa `pickableDocuments`, `attachDocuments`, `detachDocuments`
  - Scenarios: claims.invoices.pick, claims.docs.detach
  - Files: src/data/claims-repo.ts, tests/unit/claims-repo.test.ts
  - Test: npx tsc -b && npx vitest run tests/unit/claims-repo.test.ts
  - Depends: 9.2
  - UI: —
  - Done when: ba hàm không còn; test cũ cần dữ liệu thì dựng bằng `addClaimFiles`, không bỏ khẳng định nào còn đúng

- [ ] 9.4 Xóa `mergeDocuments`, `addPages`, `listDocuments`, `softDelete` và chuỗi không dùng
  - Scenarios: document-library.add.capture
  - Files: src/data/documents-repo.ts, tests/unit/documents-repo.test.ts, tests/unit/ocr-queue.test.ts, src/i18n/vi.ts
  - Test: npx tsc -b && npx vitest run
  - Depends: 9.3
  - UI: —
  - Done when: bốn hàm và key `claim.picker.*`, key riêng của trang kho không còn; toàn bộ unit test xanh

## 10. Trang quyền riêng tư

- [ ] 10.1 Ghi lưu trữ, xóa hồ sơ, tự dọn (VI và EN)
  - Scenarios: public-pages.privacy.deletion
  - Files: public/privacy/index.html, tests/unit/public-pages.test.ts
  - Test: npx vitest run tests/unit/public-pages.test.ts && npx playwright test tests/e2e/public-pages.spec.ts --trace off
  - Depends: —
  - UI: —
  - Done when: mục "Thu hồi quyền và xóa dữ liệu" và bản tiếng Anh nêu ba đường xóa, thông báo lần đầu, không khôi phục được

## 11. Ảnh thẻ từ PDF

- [ ] 11.1 `cardImageFromPdf` và `cardFieldsFromLines`
  - Scenarios: card-scan.pdf.one-page, card-scan.pdf.text-layer, card-scan.pdf.refused
  - Files: src/data/card-scan.ts, tests/unit/card-pdf.test.ts
  - Test: npx vitest run tests/unit/card-pdf.test.ts
  - Depends: 3.3
  - UI: —
  - Done when: đúng contract (JPEG ≤ 2000 px, `CARD_PDF_MAX_BYTES`); mật khẩu, hỏng, quá lớn bị từ chối phân biệt được

- [ ] 11.2 `PdfPagePicker`
  - Scenarios: card-scan.pdf.pages, card-scan.pdf.cancel, card-scan.pdf.a11y
  - Files: src/ui/PdfPagePicker.tsx, tests/unit/pdf-page-picker.test.tsx
  - Test: npx vitest run tests/unit/pdf-page-picker.test.tsx && npx tsc -b
  - Depends: 1.1, 3.3
  - UI: W7, W7a
  - Done when: đúng props contract; trang 1 trước, focus "Dùng trang này", Esc = Hủy, trả focus cho `opener`

- [ ] 11.3 `CardScan` nhận PDF
  - Scenarios: card-scan.front-only, card-scan.pick-accepts-pdf, card-scan.pdf.one-page, card-scan.pdf.pages, card-scan.pdf.cancel, card-scan.pdf.refused, card-scan.pdf.offline, card-scan.pdf.resync, card-scan.pdf.wallet, card-scan.pdf.text-layer, card-scan.pdf.scanned, card-scan.pdf.scanned-no-model
  - Files: src/ui/CardScan.tsx, tests/unit/card-scan.test.tsx, tests/unit/onboarding.test.tsx
  - Test: npx vitest run tests/unit/card-scan.test.tsx tests/unit/onboarding.test.tsx tests/unit/card-wallet.test.tsx && npx playwright test tests/e2e/account.spec.ts --trace off
  - Depends: 11.1, 11.2
  - UI: W7, W7b, W7c, W7d
  - Done when: chỉ lưu JPEG, không lưu PDF; từ chối hoặc Hủy giữ thẻ cũ; onboarding lưu JPEG sau khi tạo người; trang có lớp chữ không cần mô hình

## 12. E2E

- [ ] 12.1 E2E danh sách, trạng thái, Trang chủ
  - Scenarios: claims.list.default-active, claims.list.layout.narrow, claims.list.layout.wide, claims.status-text.list, claims.status-text.detail, claims.status-text.reason-selectable, claim-tracking.status.approved-auto, claims.invoice.not-on-home, claims.invoice.old-route, app-shell.home.shortcuts
  - Files: tests/e2e/claims-status.spec.ts
  - Test: npx playwright test tests/e2e/claims-status.spec.ts --trace off
  - Depends: 9.1, 6.2, 7.2
  - UI: W1, W2, W5
  - Done when: xanh ở cả hai project; `user-select` đọc từ computed style

- [ ] 12.2 E2E trình xem và gỡ chứng từ
  - Scenarios: document-library.view.submitted, document-library.view.pages, document-library.view.close, document-library.view.offline, document-library.view.layout.narrow, document-library.view.layout.wide, document-library.remove.confirm
  - Files: tests/e2e/claim-documents.spec.ts
  - Test: npx playwright test tests/e2e/claim-documents.spec.ts --trace off
  - Depends: 7.2, 8.1
  - UI: W3, W4
  - Done when: xanh ở 360 px và 1280 px

- [ ] 12.3 E2E lưu trữ và xóa hồ sơ
  - Scenarios: claim-tracking.archive.run, claim-tracking.archive.detail, claim-tracking.archive.layout.narrow, claim-tracking.archive.layout.wide, claim-tracking.delete-completed.run
  - Files: tests/e2e/claim-archive.spec.ts
  - Test: npx playwright test tests/e2e/claim-archive.spec.ts --trace off
  - Depends: 6.4
  - UI: W2
  - Done when: đọc IndexedDB xác nhận bytes 0 sau thao tác; hủy không đổi gì

- [ ] 12.4 E2E tự dọn
  - Scenarios: document-library.cleanup.no-claim, document-library.cleanup.live-claims, document-library.cleanup.notice-first, document-library.cleanup.notice-consent, document-library.cleanup.notice-backup, document-library.cleanup.layout.narrow, document-library.cleanup.layout.wide
  - Files: tests/e2e/cleanup.spec.ts
  - Test: npx playwright test tests/e2e/cleanup.spec.ts --trace off
  - Depends: 5.4
  - UI: W5, W6
  - Done when: nạp IndexedDB rồi tải lại: chưa đồng ý không mất gì; sau "Xóa ngay" chỉ chứng từ không dùng đến mất, chứng từ của hồ sơ sống còn

- [ ] 12.5 E2E thẻ từ PDF
  - Scenarios: card-scan.pdf.one-page, card-scan.pdf.pages, card-scan.pdf.refused, card-scan.pdf.wallet, card-scan.pdf.layout.narrow, card-scan.pdf.layout.wide
  - Files: tests/e2e/card-pdf.spec.ts
  - Test: npx playwright test tests/e2e/card-pdf.spec.ts --trace off
  - Depends: 11.3
  - UI: W7
  - Done when: PDF 1 trang và 3 trang tạo trong test; ví thẻ hiện ảnh khi offline
