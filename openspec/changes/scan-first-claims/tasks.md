## 1. Dữ liệu cá nhân và trang người

- [x] 1.1 Tối giản trường người
  - Scenarios: account.person.minimal-fields, account.person.minimal-upgrade
  - Files: src/ui/PersonForm.tsx, src/data/persons-repo.ts, src/data/account-repo.ts, src/db/db.ts, src/domain/card-ocr.ts, tests/unit/persons-repo.test.ts, tests/unit/db.v5.test.ts, tests/unit/card-ocr.test.ts, tests/unit/account-page.test.tsx, knowledge/data/persons.md
  - Test: npx vitest run tests/unit/persons-repo.test.ts tests/unit/db.v5.test.ts tests/unit/card-ocr.test.ts tests/unit/account-page.test.tsx
  - Done when: form không có CCCD/địa chỉ; người thân không có điện thoại/email/mã NV/chức danh; save ghi null; DB v5 upgrade xóa trường thừa
- [x] 1.2 Nút Quyền lợi dưới ảnh thẻ
  - Scenarios: account.person.benefits-first
  - Files: src/pages/PersonEdit.tsx, tests/unit/account-page.test.tsx
  - Done when: thứ tự DOM: khối ảnh thẻ → liên kết "Quyền lợi" → form

## 2. Cơ sở y tế

- [x] 2.1 Cơ sở loại trừ thành liên kết nhỏ
  - Scenarios: facilities.blacklist.view, facilities.blacklist.separate, facilities.blacklist.compact
  - Files: src/pages/FacilitiesPage.tsx, src/i18n/vi.ts, tests/unit/facilities-page.test.tsx, tests/e2e/facilities.spec.ts
  - Done when: không còn nút "Cơ sở loại trừ" ở khu kết quả; liên kết nhỏ ở cuối bộ lọc; khi xem loại trừ có nút "Về cơ sở bảo lãnh"

## 3. OCR: phân loại và trích xuất (thuần)

- [x] 3.1 classifyDocument — src/domain/doc-classify.ts, tests/unit/doc-classify.test.ts (dùng tests/fixtures/ocr-docs.json)
- [x] 3.2 extractClaim — src/domain/claim-extract.ts, tests/unit/claim-extract.test.ts (dùng fixture + facilities giả)

## 4. OCR: hàng đợi và chuẩn bị hồ sơ

- [x] 4.1 addFiles `read`, queue đọc mọi category và phân loại — src/data/documents-repo.ts, src/data/ocr-queue.ts, tests/unit/ocr-queue.test.ts, tests/unit/documents-repo.test.ts
- [x] 4.2 prepareClaim, readingProgress — src/data/claim-prepare.ts, tests/unit/claim-prepare.test.ts

## 5. Luồng hồ sơ 3 bước

- [x] 5.1 StepCapture, StepReading, StepCheck, ClaimWizard 3 bước — src/pages/ClaimWizard.tsx, src/ui/wizard/*, src/i18n/vi.ts, tests/unit/claim-wizard.test.tsx
- [x] 5.2 E2E — tests/e2e/claims.spec.ts, tests/e2e/helpers.ts
