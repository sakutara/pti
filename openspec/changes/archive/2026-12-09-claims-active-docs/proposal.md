# Hồ sơ đang hoạt động, xem lại chứng từ, chứng từ theo hồ sơ, lưu trữ và xóa hồ sơ đã xong

## Why

Chủ dự án (2026-12-09, hai lượt):
1. "Được duyệt" phải tự lấy số tiền tối đa, không gõ tay. Hiện `OutcomeForm` (`src/ui/OutcomeForm.tsx:100`) bắt nhập
   "Số tiền được duyệt" cho cả `approved` lẫn `partially_approved`.
2. "Được duyệt" vẫn là đang xử lý (còn chờ chi trả), không phải đã xong. Hiện `STATUS_GROUPS.done`
   (`src/data/claims-repo.ts:24`) gồm `approved, partially_approved, rejected, paid`; Trang chủ đếm "đang xử lý" chỉ
   `submitted, need_info` (`src/data/claims-summary.ts:6`).
3. Đổi bộ lọc "Tất cả" thành "Đang hoạt động", chỉ hiện hồ sơ chưa xong; "thêm mục riêng cho bị từ chối".
4. Không cho bôi chọn chữ ở các thông tin trạng thái.
5. Xem lại được chứng từ của hồ sơ đang xử lý. Hiện chi tiết hồ sơ chỉ liệt kê tên chứng từ (`ClaimsPage.tsx:363`).
6. Quản lý chứng từ ở cấp hồ sơ, không ở kho chung. Hiện có trang kho `#/documents` (`src/pages/DocumentsPage.tsx`),
   "Chọn từ kho"/"Gỡ về kho" trong hồ sơ, và kiểm trùng ảnh trên toàn kho (`hasLiveCopy`,
   `src/data/documents-repo.ts:126`). "Tự xóa luôn chứng từ cũ không dùng đến."
7. Bỏ "Xuất hóa đơn" ở trang người dùng (lối tắt Trang chủ → `#/invoice-guide[/:personId]`,
   `src/pages/InvoiceGuidePage.tsx`); giữ hướng dẫn trong bước chứng từ của hồ sơ (`StepDocuments.tsx:107`).
8. "Thêm tính năng lưu trữ cho hồ sơ đã hoàn thành, xóa hết file chứng từ, chỉ lưu lại thông tin hồ sơ."
9. "Thêm tính năng xóa hồ sơ cho hồ sơ đã hoàn thành."
10. "Thêm tính năng ảnh thẻ bảo hiểm cần có khả năng nhận file PDF." Hiện `CardScan` chỉ nhận `image/*`
   (`src/ui/CardScan.tsx:145,154`); `saveImage` thu nhỏ ảnh về 2000 px (`src/data/files-repo.ts:22`). Hiện chỉ xóa được nháp chưa gửi (`deleteDraft`, `claims-repo.ts:342`).

Thêm một sự thật quan trọng: xóa mềm hiện **không giải phóng dung lượng** — tệp `deleted: 1` vẫn giữ nguyên `blob`
(không có chỗ nào xóa cứng, `src/data/files-repo.ts:90`), và bản sao lưu vẫn chứa bytes của tệp đã xóa
(`src/data/backup.ts:83`). Lưu trữ muốn có ý nghĩa thì phải bỏ bytes.

## What Changes

- **Được duyệt**: số tiền được duyệt = `totalClaimed`, hiện chỉ đọc. "Duyệt một phần" vẫn nhập tay. (Q1 — giả định)
- **Nhóm trạng thái** (5 chip, không còn "Tất cả"): **Đang hoạt động** (mặc định) = Đang soạn ∪ Đang xử lý ·
  **Đang soạn** = draft, ready · **Đang xử lý** = submitted, need_info, approved, partially_approved ·
  **Bị từ chối** = rejected · **Đã xong** = paid. Hồ sơ bị từ chối không nằm trong "Đang hoạt động" (QA, chấp nhận). Trang chủ
  "n hồ sơ đang xử lý" đếm nhóm Đang xử lý mới.
- **Hồ sơ đã hoàn thành** = `paid` hoặc `rejected` — là hồ sơ được lưu trữ và xóa (QB, chấp nhận).
- **Không bôi chọn chữ** ở chip trạng thái, dòng hồ sơ, nhãn trạng thái, dấu quá hạn / chưa nộp bản gốc / đã lưu trữ,
  ngày + nhãn trạng thái của dòng thời gian, các dòng đếm ở Trang chủ. Lý do, số tiền, ghi chú vẫn chọn được.
- **Xem chứng từ**: chi tiết hồ sơ (mọi trạng thái còn ảnh) và thẻ trang ở bước Kiểm tra mở trình xem chỉ đọc.
- **Chứng từ theo hồ sơ**: bỏ trang kho và lối tắt "Chứng từ"; chứng từ chỉ được tạo trong hồ sơ (cùng transaction);
  gỡ = xóa (có xác nhận); kiểm trùng ảnh trong một hồ sơ; xóa nháp xóa luôn chứng từ (Q3 — giả định); bỏ gộp / thêm
  trang (Q4 — giả định); trang đọc lỗi có "Đọc lại" trên thẻ trang. Bỏ luôn bộ chọn chứng từ có sẵn.
- **Tự dọn chứng từ không dùng đến**: chứng từ sống không thuộc hồ sơ nào (`claimId` null, chưa sửa trong 24 giờ) hoặc
  thuộc hồ sơ đã bị xóa được xóa tự động lúc mở app và sau khi khôi phục bản sao lưu. Quy tắc bảo thủ: không bao giờ
  đụng tệp ảnh thẻ, tệp của hồ sơ còn sống, hay chứng từ trỏ tới hồ sơ chưa có trên máy. Lần đầu trên máy đang có
  chứng từ như vậy thì báo trước một lần (số lượng, "Sao lưu trước", "Xóa ngay") (QC, chấp nhận); sau đó tự xóa và báo sau ở Trang chủ.
- **Giải phóng dung lượng**: mọi lần xóa chứng từ/tệp từ nay (gỡ, xóa nháp, dọn, lưu trữ, xóa hồ sơ) giữ bản ghi xóa
  mềm nhưng thay `blob` bằng Blob rỗng (`bytes: 0`); lần dọn cũng làm rỗng các tệp đã xóa mềm trước đây.
- **Lưu trữ hồ sơ đã hoàn thành** ("Lưu trữ", có xác nhận, không hoàn tác): xóa mọi chứng từ của hồ sơ, tệp ảnh/PDF,
  hai tệp PDF đã dựng; giữ toàn bộ thông tin hồ sơ, dòng thời gian và một bảng tóm tắt chứng từ (loại, ngày, số tiền).
  Hồ sơ đã lưu trữ chỉ đọc: không "Sửa và nộp lại", không "Sửa kết quả".
- **Xóa hồ sơ đã hoàn thành** ("Xóa hồ sơ", có xác nhận, không hoàn tác): xóa hồ sơ, dòng thời gian, chứng từ và tệp.
- **Ảnh thẻ từ PDF**: nút "Chọn ảnh" ở trang người được bảo hiểm và màn hình tạo tài khoản nhận thêm PDF (nút chụp
  vẫn chỉ ảnh). PDF được dựng trên máy thành JPEG ≤ 2000 px và lưu như ảnh thẻ; không lưu tệp PDF. PDF một trang dùng
  trang đó; nhiều trang thì cho chọn trang (QD, chấp nhận). Từ chối PDF có mật khẩu, hỏng hoặc > 20 MB. Trang có lớp chữ thì đọc
  trường thẻ từ chữ (không cần mô hình), không có thì đọc ảnh bằng VietOCR. Ví thẻ, sao lưu, đồng bộ không đổi (vẫn là
  tệp JPEG `card-front`). Ảnh thẻ hiện không nằm trong PDF hồ sơ / email và change này không đổi điều đó. Dọn và
  xóa-giải-phóng không bao giờ đụng tệp ảnh thẻ.
- **Xuất hóa đơn**: bỏ lối tắt Trang chủ, route `#/invoice-guide[/:personId]` và `InvoiceGuidePage` (cách hiểu này
  chủ dự án chưa phản đối nhưng chưa xác nhận); thẻ hướng dẫn vẫn có trong bước chứng từ của hồ sơ.

## Out of scope
- Chuyển chứng từ giữa các hồ sơ; khôi phục hồ sơ đã lưu trữ/đã xóa; lưu trữ tự động theo thời gian.
- Theo dõi hạn chi trả của hồ sơ đã duyệt; khiếu nại phần chưa chi khi duyệt một phần.
- Bộ chuyển đổi đồng bộ Google Drive (hiện chỉ có `localOnlyAdapter`, `src/sync/adapters.ts:12`); change này chỉ
  đảm bảo op xóa đúng để adapter sau dùng.

## Impact

- Specs: `account` (sửa Card photo first; thêm Card from a PDF file, Card fields from a PDF text layer), `claim-tracking` (sửa Status updates; thêm Approved amount from the total, Archive completed claim, Delete
  completed claim), `claims` (sửa Claim invoices, Document checklist, Invoice guidance, Claim list; thêm Claim status
  groups, Invoice guidance only in claims, Status text not selectable), `app-shell` (sửa Home summary), `document-library`
  (sửa Add photos; thêm Edit/Remove claim documents, Same image in several claims, No documents page, Claim document
  viewer, Unused document cleanup, Deleted files free their bytes; bỏ Documents layout, Organise documents, Delete
  documents), `document-ocr` (sửa Reading queue).
- Code: `src/data/claims-repo.ts`, `src/data/claims-summary.ts`, `src/data/documents-repo.ts`, `src/data/files-repo.ts`,
  mới `src/data/document-cleanup.ts`, `src/data/backup.ts` (gọi dọn sau khôi phục), `src/main.tsx` (gọi dọn khi mở),
  `src/lib/pdf-read.ts`, `src/data/card-scan.ts`, `src/ui/CardScan.tsx`, mới `src/ui/PdfPagePicker.tsx`,
  `src/domain/claim-types.ts`, `src/pages/ClaimsPage.tsx`, `src/pages/HomePage.tsx`,
  `src/routes.tsx`, `src/router.ts`, `src/ui/OutcomeForm.tsx`, `src/ui/OutcomeUndo.tsx`, `src/ui/Timeline.tsx`,
  `src/ui/RequirementRow.tsx`, `src/ui/wizard/StepInvoices.tsx`, `StepCapture.tsx`, `ClaimPages.tsx`, mới
  `src/ui/DocumentViewer.tsx`, mới `src/ui/ClaimEndActions.tsx`, `src/i18n/vi.ts`; xóa `src/pages/DocumentsPage.tsx`,
  `src/pages/InvoiceGuidePage.tsx`, `src/ui/DocumentEditor.tsx`, `DocumentFilters.tsx`, `AddDocumentBar.tsx`,
  `DocumentPicker.tsx`.
- Dữ liệu: `Claim` thêm 2 trường không index (`archivedAt`, `archivedDocuments`) — không cần Dexie version mới; định
  dạng sao lưu không đổi (tệp rỗng là entry 0 byte). Không migration chạy một lần; việc dọn là quy tắc chạy mỗi lần mở.
- Icons: mới `archive` (hộp lưu trữ).
- Trang tĩnh: `public/privacy/index.html` mục "Thu hồi quyền và xóa dữ liệu" thêm lưu trữ, xóa hồ sơ, tự dọn chứng từ
  (VI và EN) — quy tắc profile: giữ `/privacy/` đúng khi cách xử lý dữ liệu đổi.
- Quyết định: [0017 Chứng từ thuộc hồ sơ](../../../knowledge/decisions/0017-claim-scoped-documents.md) (draft).
- Một change: mọi phần cùng sửa `ClaimsPage.tsx`, `claims-repo.ts`, `documents-repo.ts`, `vi.ts`; lưu trữ/xóa dựa
  trên cùng hàm xóa-có-giải-phóng của chứng từ theo hồ sơ.

## Owner answers (2026-12-09)
- Q1 "Được duyệt" lấy đúng tổng, không sửa — **giả định** theo đề xuất (chưa trả lời).
- Q2 Từ chối → "thêm mục riêng cho bị từ chối" — chip "Bị từ chối".
- Q3 Xóa nháp xóa luôn chứng từ — **giả định** theo đề xuất.
- Q4 Bỏ gộp / thêm trang — **giả định** theo đề xuất.
- Chứng từ cũ → tự xóa; thêm lưu trữ và xóa cho hồ sơ đã hoàn thành.

## Accepted (2026-12-09)
Chủ dự án chấp nhận các đề xuất QA–QD:
- QA Hồ sơ bị từ chối không nằm trong "Đang hoạt động", chỉ ở chip "Bị từ chối".
- QB Hồ sơ bị từ chối được lưu trữ / xóa; xác nhận ghi rõ "không nộp lại được nữa".
- QC Lần dọn đầu tiên trên mỗi máy luôn báo trước (số lượng, "Sao lưu trước", "Xóa ngay"); sau đó tự xóa, báo sau.
- QD Ảnh thẻ từ PDF nhiều trang: cho chọn trang, mặc định trang 1.

## Clarifications after planning (SA, 2026-12-09)
- Ngày hóa đơn, chọn số tiền gợi ý khác và dấu "Ảnh có thể mờ" **được giữ**, chuyển vào dòng hóa đơn / thẻ trang của hồ
  sơ (design Decision 13). Không mất chức năng nào ngoài gộp / thêm trang (Q4).
- Không có đồng ý ngầm cho việc tự dọn: kể cả máy mới, lần đầu có chứng từ không dùng đến (thường sau khôi phục sao lưu
  cũ) đều hỏi trước. Việc làm rỗng bytes của tệp đã xóa trước đây chạy không cần đồng ý (không xóa thêm dữ liệu nào).
- Xác nhận xóa nháp: "Xóa hồ sơ nháp này cùng {count} chứng từ ({size})? Ảnh đã chụp sẽ bị xóa, không khôi phục được."
