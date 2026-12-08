# Sửa kết quả ghi nhầm, bổ sung bằng văn bản, nộp lại hồ sơ bị từ chối

## Why

Chủ dự án (2026-12-08):
1. Ghi nhầm kết quả (ví dụ chọn "Từ chối" thay vì "Chấp nhận") thì không sửa được: `rejected` không còn chuyển
   trạng thái nào (`src/domain/claim-status.ts` `CLAIM_TRANSITIONS.rejected = []`), `approved` chỉ còn sang `paid`.
2. "Cần bổ sung": PTI hay yêu cầu thêm thông tin bằng văn bản (giải trình, sửa trường trên giấy yêu cầu), không chỉ ảnh.
   Hiện app không ghi được PTI yêu cầu gì (form kết quả không có ô ghi chú cho `need_info`), chỉ cho thêm ảnh
   (`accessOf('need_info') = 'documents'`), và không gửi lại được nếu không có ảnh mới (`build.noNewPhotos`).
3. Bị từ chối thì hết đường: không mở lại để sửa theo lý do từ chối rồi nộp lại.

## What Changes

- **Sửa kết quả vừa ghi** ("Sửa kết quả"): hoàn tác kết quả gần nhất (need_info, approved, partially_approved,
  rejected, paid) về trạng thái trước đó, xóa mềm sự kiện ghi nhầm, khôi phục số tiền/lý do; rồi ghi lại kết quả đúng.
  Không hoàn tác được việc đã gửi email (`submitted`).
- **Cần bổ sung**: ghi "Nội dung PTI yêu cầu" khi chọn `need_info`; trang chi tiết và bước Kiểm tra hiện nội dung đó.
  Khi bổ sung được sửa các trường của bước Kiểm tra (trừ loại hồ sơ và người được bảo hiểm), thêm ảnh, và viết
  "Thông tin bổ sung" (văn bản vào thân email). Gửi lại được khi có ảnh mới **hoặc** có văn bản bổ sung.
- **Nộp lại sau khi bị từ chối**: nút "Sửa và nộp lại" mở lại hồ sơ (`rejected → draft`) ở bước Kiểm tra, lý do từ chối
  hiện ở đầu bước; người dùng sửa, thêm/bỏ chứng từ, viết giải trình, rồi đi lại luồng dựng tệp → gửi đầy đủ với tiêu
  đề "[Nộp lại] ". Hồ sơ mở lại không xóa được.

## Out of scope
- Nộp lại khi duyệt một phần (khiếu nại phần chưa chi) — câu hỏi mở Q3.
- Trả lời trong cùng Gmail thread (app không reply thread, `src/lib/gmail.ts`).

## Impact

- Specs: `claim-tracking` (Status updates sửa; thêm Outcome correction, Reapply after rejection),
  `claim-submission` (Supplementary submission sửa).
- Code: `src/domain/claim-status.ts`, `src/domain/claim-types.ts`, `src/domain/email.ts`, `src/data/claims-repo.ts`,
  `src/data/send-claim.ts`, `src/pages/ClaimsPage.tsx`, `src/pages/ClaimWizard.tsx`, `src/ui/OutcomeForm.tsx`,
  `src/ui/wizard/StepReview.tsx` (+ ô văn bản ở bước Kiểm tra), `src/i18n/vi.ts`.
- Dữ liệu: thêm trường không đánh index `Claim.supplementText` — không cần Dexie version mới.
- Knowledge: `knowledge/domain/claim.md`, `knowledge/data/claims.md` cập nhật khi archive.
