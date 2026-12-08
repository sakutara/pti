# Hồ sơ bắt đầu từ ảnh chụp chứng từ

## Why

Tạo hồ sơ hiện có 6 bước (người, loại, điều trị, hóa đơn, chứng từ, kiểm tra): người dùng phải chọn loại, gõ ngày, cơ sở,
chẩn đoán, số ngày nghỉ, tích các tình huống… rồi mới thêm ảnh. Chủ dự án muốn ngược lại (2026-11-28): **chụp/tải ảnh
trước**, app đọc chữ trên máy (VietOCR) để tự nhận loại chứng từ, ngày, cơ sở, chẩn đoán, số tiền và chuẩn bị sẵn hồ sơ;
bước cuối người dùng chỉ kiểm tra, sửa nếu cần và nộp. Không bắt nhập tay mọi thứ.

Cùng đợt:
- Hồ sơ cá nhân đang giữ thông tin không dùng tới (CCCD, địa chỉ; với người thân còn điện thoại, email, mã nhân viên,
  chức danh, ngân hàng). Bỏ hết những gì giấy yêu cầu bồi thường và ví thẻ không cần.
- Nút "Quyền lợi" lên đầu trang người được bảo hiểm, ngay dưới ảnh thẻ.
- Trang Cơ sở y tế không hiện khu "Cơ sở loại trừ" ngay dưới ô tìm kiếm; chỉ còn một nút nhỏ để tra khi cần.

## What Changes

- **Luồng hồ sơ 3 bước**: Chụp chứng từ → Đọc (tự động) → Kiểm tra & nộp. Bỏ các bước chọn loại, điều trị, hóa đơn,
  chứng từ riêng lẻ; các trường đó nằm chung ở trang kiểm tra, điền sẵn từ OCR.
- **OCR mọi trang chứng từ của hồ sơ** (trước chỉ hóa đơn) và phân loại từng trang.
- **Trích xuất hồ sơ** từ toàn bộ chữ đọc được: loại hồ sơ, ngày khám / vào viện / ra viện, cơ sở (khớp danh sách CSYT),
  chẩn đoán, lý do, số ngày nghỉ, các tình huống.
- **Tối giản dữ liệu cá nhân**: không lưu CCCD, địa chỉ; người thân chỉ giữ thông tin thẻ và nhận dạng. DB v5 xóa trường thừa.
- **Trang người**: Ảnh thẻ → Quyền lợi → form.
- **Cơ sở y tế**: bỏ nút "Cơ sở loại trừ" khỏi thanh kết quả; liên kết nhỏ cuối khu bộ lọc.

## Impact

- Specs: claims, document-ocr, account, facilities.
- Code: `src/pages/ClaimWizard.tsx`, `src/ui/wizard/*`, `src/data/ocr-queue.ts`, `src/data/documents-repo.ts`, mới
  `src/domain/doc-classify.ts`, `src/domain/claim-extract.ts`, `src/data/claim-prepare.ts`; `src/ui/PersonForm.tsx`,
  `src/pages/PersonEdit.tsx`, `src/db/db.ts`; `src/pages/FacilitiesPage.tsx`.
- Hồ sơ nháp đang ở bước 2–5 mở ở trang kiểm tra; không mất dữ liệu.
