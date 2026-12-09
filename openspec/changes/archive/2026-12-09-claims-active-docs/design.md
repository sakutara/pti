# Design — claims-active-docs

## Context
- Nhóm trạng thái: `STATUS_GROUPS` (`src/data/claims-repo.ts:21`) `drafting`, `inProgress [submitted, need_info]`,
  `done [approved, partially_approved, rejected, paid]`; chip "Tất cả" = group `null`, mặc định (`ClaimsPage.tsx:34,79,99`).
  Trang chủ đếm `submitted|need_info` (`src/data/claims-summary.ts:6`).
- Vòng đời (`src/domain/claim-status.ts:9`): `approved|partially_approved → paid`, `rejected → draft` (nộp lại), `paid`
  hết. `undoOutcome` (`claims-repo.ts:447`) hoàn tác được `paid` và `rejected`.
- Kết quả: `OutcomeForm` hỏi số tiền cho `approved` và `partially_approved`; `validateOutcome` 0..tổng (`claim-status.ts:53`).
- Chứng từ: `DocumentRecord.claimId: string | null` (`src/domain/document-types.ts:36`), index `claimId` (Dexie v3).
  Một chứng từ thuộc tối đa một hồ sơ — không có chứng từ dùng chung giữa hồ sơ; một ảnh (sha256) không nằm ở hai
  chứng từ sống (`hasLiveCopy`, `documents-repo.ts:126`). Tệp có `ownerType 'person'|'claim'|'document'`, `kind
  'card-front'|'card-back'|'document'|'bundle'` (`src/domain/types.ts:9-11`).
- Nguồn chứng từ không hồ sơ (trước change này): trang kho, "Gỡ về kho", `deleteDraft` (`claims-repo.ts`), khoảng
  hở giữa thêm tệp và gắn vào hồ sơ (2 transaction trong `StepCapture.tsx`), và khôi phục sao lưu. Change này bỏ trang
  kho, "Gỡ về kho" và khoảng hở (task 9.3 xóa các hàm gắn/gỡ cũ); còn lại khôi phục sao lưu → do `cleanupDocuments` xử lý.
- **Xóa mềm không giải phóng bytes**: `softDelete`/`softDeleteFile` chỉ đặt `deleted: 1` (`documents-repo.ts:504`,
  `files-repo.ts:90`); không có xóa cứng ở đâu. Sao lưu xuất bytes của mọi tệp kể cả đã xóa (`backup.ts:83`).
- Khôi phục sao lưu gộp theo `updatedAt` mới hơn thắng, hòa thì giữ bản trên máy (`backup.ts:166`), và xếp op outbox.
- Đồng bộ: chỉ có `localOnlyAdapter` (ack mọi op, không pull — `src/sync/adapters.ts:12`, `src/main.tsx:9`). Dữ liệu
  từ thiết bị khác hiện chỉ vào qua **khôi phục sao lưu**. Adapter Drive (0008) chưa có.
- Ảnh thẻ: `CardScan` (`src/ui/CardScan.tsx:142-158`) có input chụp và input chọn, đều `accept="image/*"`; dùng ở
  `PersonEdit.tsx:170` và Onboarding. `saveImage(db, {type:'person'}, 'card-front', file)` thu nhỏ ≤ 2000 px, gắn
  `cardFrontFileId`, xóa mềm ảnh cũ (`files-repo.ts:22-80`). `readCardFields(image)` chạy VietOCR hai lượt
  (`src/data/card-scan.ts:17`); `parseCardText(lines, today)` (`src/domain/card-ocr.ts:117`). Ảnh thẻ **không** đi vào
  PDF hồ sơ hay email (không có tham chiếu `cardFrontFileId` trong `send-claim.ts`, `attachments-pdf.ts`).
  `pdf-read.ts` có `readPdf` (số trang, mật khẩu, chữ gộp mọi trang) và `renderPage(file, n, longEdge)` → JPEG.
- Xuất hóa đơn: lối tắt `#/invoice-guide` (`HomePage.tsx:78`), route `/invoice-guide/:personId?` (`routes.tsx:38`);
  trong hồ sơ `StepDocuments.tsx:100-107` — giữ.

## Goals / Non-goals
- Goals: G1 duyệt toàn bộ không gõ số; G2 nhóm trạng thái đúng nghĩa, mặc định chỉ hồ sơ chưa xong, chip riêng cho từ
  chối; G3 thông tin trạng thái không bôi chọn; G4 xem ảnh chứng từ; G5 mọi chứng từ thuộc một hồ sơ, chứng từ không
  dùng đến tự xóa mà không bao giờ xóa thứ đang dùng; G6 bỏ xuất hóa đơn cấp người; G7 lưu trữ hồ sơ đã hoàn thành
  (giải phóng dung lượng thật); G8 xóa hồ sơ đã hoàn thành.
- Non-goals: khôi phục sau lưu trữ/xóa; lưu trữ tự động; adapter Drive; đổi Dexie schema / định dạng sao lưu.

## Decisions
1. **"Được duyệt" = `totalClaimed`** (Q1 giả định, chủ dự án không phản đối). `OutcomeForm` không có ô số tiền cho `approved`, hiện số tiền chỉ
   đọc. `setStatus(…, 'approved')` thiếu `approvedAmount` thì lấy `claim.totalClaimed` (cả `event.amount`).
   `validateOutcome` giữ 0..tổng (bản ghi cũ, hoàn tác).
2. **Nhóm** (Q2 trả lời; QA): `active = drafting ∪ inProgress`, `drafting [draft, ready]`, `inProgress [submitted,
   need_info, approved, partially_approved]`, `rejected [rejected]`, `done [paid]`. Mặc định `active`, không có nhóm tất
   cả ở UI. `countOpenClaims` = `inProgress`. Hồ sơ đã lưu trữ vẫn ở nhóm theo trạng thái, có dấu "Đã lưu trữ".
3. **Hồ sơ đã hoàn thành** = `status ∈ {paid, rejected}` (QB). Hàm thuần `isCompleted(claim)` trong `claim-status.ts`.
   Từ chối tính là hoàn thành vì PTI đã trả lời xong; mở lại là việc tùy người dùng. Lưu trữ/xóa hồ sơ từ chối nghĩa là
   bỏ quyền nộp lại — xác nhận nói rõ.
4. **`select-none` theo phần tử** (không đặt toàn trang): nhãn trạng thái, chip, dòng hồ sơ, dấu, ngày + nhãn dòng thời
   gian, dòng đếm Trang chủ. Lý do, số tiền, ghi chú chọn được.
5. **Trình xem = `<dialog>` gốc** (`showModal`), chỉ đọc, ảnh: 1 trang/tệp; PDF: `pdfPageCount` + `renderPage` từng
   trang cạnh dài 1600 px. Hồ sơ đã lưu trữ không có ảnh → chi tiết hiện bảng tóm tắt thay cho ảnh thu nhỏ.
6. **Chứng từ thuộc hồ sơ** ([0017](../../../knowledge/decisions/0017-claim-scoped-documents.md)):
   `addClaimFiles` ghi `claimId` cùng transaction; kiểm trùng trong hồ sơ; gỡ = `removeClaimDocuments` (xóa + giải
   phóng, 1 transaction, có xác nhận); `deleteDraft` xóa luôn chứng từ (Q3 giả định); bỏ kho, `DocumentEditor`,
   `mergeDocuments`, `addPages`, `listDocuments` (Q4 giả định), `DocumentPicker` và các hàm chọn/gắn/gỡ chứng từ kho
   cũ (đã xóa ở task 9.3, không còn trong `src/`). Đọc lại trang lỗi trong `ClaimPages`.
7. **Xóa = bia mộ (tombstone), không xóa cứng.** Một hàm nội bộ `purgeFiles(db, fileIds, t)` (files-repo): với mỗi tệp
   đặt `deleted: 1`, `blob: new Blob([])`, `bytes: 0`, `updatedAt: t`, xếp `file.delete`. Bản ghi vẫn còn (vài trăm
   byte) để: (a) khôi phục bản sao lưu cũ hơn không làm sống lại tệp — `updatedAt` của bia mộ mới hơn thắng
   (`backup.ts:166`); (b) adapter Drive sau này nhận `file.delete` có thứ tự. Mọi đường xóa chứng từ / tệp dùng
   `purgeFiles`: gỡ, xóa nháp, dọn, lưu trữ, xóa hồ sơ, `discardBundle`. Xuất sao lưu ghi entry 0 byte cho bia mộ
   (nhập cần entry tồn tại, `backup.ts:151`; `Uint8Array(0)` hợp lệ — TL thêm unit test).
8. **Tự dọn chứng từ không dùng đến** (`src/data/document-cleanup.ts`, `cleanupDocuments(db, now)`):
   - **Chứng từ không dùng đến** = `deleted === 0` **và** một trong:
     (i) `claimId === null` và `updatedAt < now − 24 h`;
     (ii) `claimId` trỏ tới hồ sơ **có trên máy** với `deleted === 1`.
     Chứng từ trỏ tới hồ sơ **không có trên máy** được giữ (có thể hồ sơ chưa tới — khôi phục từng phần, adapter tương
     lai). Hồ sơ nháp, đang soạn, `ready`, `need_info`, đã lưu trữ đều là hồ sơ sống → chứng từ của chúng không bao giờ bị dọn.
   - Ngưỡng 24 h che tab chạy bản cũ (còn ghi `claimId` null rồi mới gắn) và mọi luồng chưa biết.
   - **Tệp an toàn**: chỉ xóa tệp trong `doc.fileIds` có `ownerType === 'document' && ownerId === doc.id`. Nếu bất kỳ
     tệp nào của chứng từ còn được tham chiếu bởi hồ sơ sống (`bundleFileIds`, `lastSubmittedFileIds`) hoặc người sống
     (`cardFrontFileId`, `cardBackFileId`) thì **giữ cả chứng từ**. Không bao giờ đụng tệp `ownerType` khác.
   - **Thu gọn bytes (không cần đồng ý)**: mỗi lần chạy cũng làm rỗng bytes các tệp `ownerType 'document'|'claim'` đã
     `deleted: 1` mà `bytes > 0` (xóa mềm từ trước change này), không đổi `updatedAt`, không xếp op. Việc này chạy cả khi
     chưa có đồng ý: tệp đó đã bị người dùng xóa, không có đường nào trong app làm sống lại một tệp đã xóa, và khôi phục
     bản sao lưu có bản sống mới hơn thì mang bytes của chính bản sao lưu. Đồng ý chỉ chặn việc **xóa chứng từ sống**.
   - Mỗi chứng từ một transaction, kiểm lại điều kiện bên trong transaction; xếp `document.delete` + `file.delete`.
   - **Khi chạy**: sau khi mở DB lúc khởi động (idle, sau `createSyncEngine().start()`), và ngay sau khi
     `importBackup` commit. Không chạy song song với chính nó (single-flight).
   - **Người dùng thấy gì** (QC): lần đầu trên một máy mà danh sách (i)+(ii) khác rỗng, không xóa gì; Trang chủ hiện hộp
     "Có n chứng từ cũ không thuộc hồ sơ nào (x MB). Ứng dụng sẽ tự xóa chúng, không khôi phục được." với
     [Sao lưu trước] (→ `#/account`, phần Sao lưu) và [Xóa ngay]. Chọn "Xóa ngay" ghi cờ thiết bị
     `cleanup.consent` (settings, device-only, không vào sao lưu) rồi dọn. Từ đó dọn tự động; nếu có xóa thì Trang chủ
     hiện một dòng `role=status` "Đã tự xóa n chứng từ cũ không thuộc hồ sơ nào." (đóng được), và Tài khoản → Dung lượng
     ghi lần dọn gần nhất (ngày, số chứng từ). **Không có đồng ý ngầm**: máy mới cài cũng chỉ có đồng ý khi người dùng
     bấm "Xóa ngay". Vì từ change này không luồng nào tạo chứng từ không dùng đến, máy mới chỉ gặp hộp hỏi khi khôi phục
     một bản sao lưu cũ có chứng từ như vậy — đúng lúc cần hỏi (QC đã chấp nhận: lần dọn đầu trên mỗi máy luôn báo trước).
   - Sau khôi phục: chưa đồng ý → không xóa, kết quả khôi phục ở Tài khoản ghi thêm "Có n chứng từ cũ không thuộc hồ sơ
     nào; xem Trang chủ." và Trang chủ hiện hộp hỏi. Đã đồng ý → xóa ngay, kết quả khôi phục ghi "Đã tự xóa n chứng từ cũ
     không thuộc hồ sơ nào." (và dòng ở Trang chủ).
   - Thiết bị cũ / bản sao lưu: khôi phục mang vào chứng từ (i) → dọn theo quy tắc đồng ý ở trên. Bản
     sao lưu chứa chứng từ của hồ sơ đã xóa trên máy này: bia mộ hồ sơ mới hơn → hồ sơ vẫn xóa → (ii) dọn chứng từ.
9. **Lưu trữ** (`archiveClaim(db, claimId)`): chỉ khi `isCompleted && archivedAt === null`. Một transaction:
   - Lấy chứng từ sống của hồ sơ → `archivedDocuments = [{ category, docDate, amount, amountConfirmed }]` theo thứ tự
     hiển thị; xóa mềm từng chứng từ + `purgeFiles(doc.fileIds)`.
   - `purgeFiles(bundleFileIds)`; `bundleFileIds = []`, `lastSubmittedFileIds = []`; xóa settings bản nháp gửi của hồ sơ
     (`unsavedKey(claimId)`, `send-claim.ts:117`) nếu có.
   - Giữ: mọi trường khác của `Claim` (người, loại, ngày, cơ sở, lý do, chẩn đoán, số ngày nghỉ, cờ, tổng, số duyệt, lý
     do từ chối, ngân hàng, ngày gửi, kênh gửi, Gmail thread, ngày nộp bản gốc) và mọi `claimEvents`.
   - `archivedAt = now`; thêm sự kiện? Không — lưu trữ không phải trạng thái PTI; dòng thời gian không đổi, chi tiết hiện
     "Đã lưu trữ ngày …".
   - Op: `claim.upsert`, `document.delete`×n, `file.delete`×m.
   - **Không đảo ngược** (bytes đã mất; khôi phục bản sao lưu cũ cũng không đưa lại vì bia mộ mới hơn).
   - Sau lưu trữ hồ sơ chỉ đọc: `reopenClaim`, `undoOutcome`, `setStatus` trả `error.claimArchived` (mã mới); UI ẩn
     "Sửa và nộp lại", "Sửa kết quả", form kết quả. `totalClaimed` không tính lại (không còn hóa đơn sống) —
     `afterDocumentsChanged` không được gọi cho hồ sơ đã lưu trữ.
10. **Xóa hồ sơ đã hoàn thành** (`deleteCompletedClaim(db, claimId)`): khi `isCompleted` (đã lưu trữ hay chưa). Một
   transaction: chứng từ → xóa mềm + `purgeFiles`; `purgeFiles(bundleFileIds)`; mọi `claimEvents` → `deleted: 1`
   (`claimEvent.delete`); hồ sơ → `deleted: 1` (`claim.delete`); settings bản nháp gửi. Xác nhận tại chỗ nêu số chứng
   từ, dung lượng và (với từ chối) "không nộp lại được". Không đảo ngược. `deleteDraft` giữ cho nháp chưa gửi.
11. **Bỏ `InvoiceGuidePage` và route**; link cũ rơi vào route lạ → Trang chủ. Giữ `InvoiceGuide` trong bước chứng từ.

12. **Ảnh thẻ từ PDF = dựng thành JPEG lúc chọn.** `CardScan` input chọn `accept="image/*,application/pdf"` (input
    chụp giữ `image/*`). Tệp PDF: kiểm ≤ 20 MB, `readPdfPage(file, n)` (mới: số trang, mật khẩu, dòng chữ của riêng trang
    n); mật khẩu / hỏng / quá lớn thì báo và giữ thẻ cũ. 1 trang → dùng luôn; nhiều trang → `PdfPagePicker` (dialog,
    trang 1 trước, Trước/Sau, "Dùng trang này", "Hủy") (QD chấp nhận 2026-12-09). Trang đã chọn → `renderPage(file, n, 2000)` → JPEG
    → `onImage(jpeg)` như ảnh chụp (`saveImage` không đổi, mime `image/jpeg`). Không lưu PDF: ví thẻ, ảnh thu nhỏ, OCR,
    sao lưu đều làm việc với ảnh, và một PDF thẻ có thể chứa thẻ của người khác. Đọc trường: trang có lớp chữ
    (`hasTextLayer`) → `parseCardText` ngay, không cần mô hình; không có → `readCardFields(jpeg)` như ảnh (chờ mô hình
    nếu chưa có). Chạy offline (pdf.js trong precache). Onboarding: JPEG đã dựng là ảnh chờ lưu sau khi tạo người.
    Ảnh thẻ không vào PDF hồ sơ / email — không đổi. Tệp thẻ (`ownerType 'person'`) nằm ngoài `purgeFiles` và dọn, kể cả
    bản cũ đã xóa mềm; thay thẻ vẫn xóa mềm như cũ. Khôi phục sao lưu: tệp thẻ JPEG như trước, không có gì mới.

13. **Sửa chứng từ trong hồ sơ thay cho `DocumentEditor`** (task 8.5). Ba thứ chỉ có ở trình sửa của kho được đưa vào
    hồ sơ, không bỏ:
    - **Ngày hóa đơn**: `InvoiceRow` (`StepInvoices.tsx:196`) thêm ô `<input type="date">` "Ngày hóa đơn {n}" dưới số
      tiền; đổi xong lưu `updateDocument(db, id, { docDate })` khi blur/change (rỗng → `null`), qua `onBeforeEdit`
      như ô số tiền. Ngày đọc từ OCR hiện sẵn trong ô. Ô chỉ đọc khi `readOnly`. Hồ sơ `need_info`: thay đổi thật bỏ tệp đã
      dựng như các sửa chứng từ khác (`afterClaimedDocumentChanged`).
    - **Số tiền gợi ý khác**: khi `!amountConfirmed && ocrCandidates.length > 1`, `InvoiceRow` hiện "Số tiền đọc được:"
      và một nút cho mỗi gợi ý (`aria-pressed` = đang là `amount`, nhãn phụ "có nhãn tổng tiền" / "không rõ nhãn", như
      `DocumentEditor.tsx:248-268`); bấm = `confirmAmount(db, id, c.amount)`. Nút "Xác nhận {số}" hiện có giữ nguyên cho
      gợi ý đang chọn. `ocrStatus 'done'`, không số, không gợi ý → "Không đọc được tổng tiền, nhập tay." (key sẵn có
      `documents.amount.none`).
    - **Dấu ảnh mờ**: chứng từ `lowResolution` hiện nhãn "Ảnh có thể mờ" (key sẵn có `documents.status.lowResolution`)
      trên thẻ trang (`ClaimPages`), dòng hóa đơn, ảnh thu nhỏ của dòng yêu cầu và tiêu đề trình xem; khi thêm,
      thông báo "{name} có thể không đủ rõ để đọc." (`documents.add.lowResolution`) cho mỗi tệp trong
      `AddFilesResult.lowResolution` ở cả ba nơi thêm (chụp đầu, hóa đơn, dòng yêu cầu).
    Chuỗi: thêm `claim.invoices.date` ("Ngày hóa đơn {n}"), `claim.invoices.suggested` ("Số tiền đọc được:"); còn lại dùng
    key `documents.*` sẵn có (giữ chúng khi xóa `DocumentEditor`).

## Module boundaries (TL chia task theo dòng này)
| # | phần | files |
|---|---|---|
| A | domain + repo trạng thái | `src/domain/claim-status.ts` (`isCompleted`), `src/domain/claim-types.ts` (2 trường), `src/data/claims-repo.ts` (`STATUS_GROUPS`, `setStatus` mặc định, khóa đã lưu trữ), `src/data/claims-summary.ts` |
| B | xóa có giải phóng | `src/data/files-repo.ts` (`purgeFiles`; `discardBundle`, `softDeleteFile` dùng nó), `src/data/backup.ts` (export entry 0 byte — kiểm) |
| C | repo chứng từ theo hồ sơ | `src/data/claims-repo.ts` (`addClaimFiles`, `removeClaimDocuments`, `deleteDraft`), `src/data/documents-repo.ts` (`addFiles` nội bộ, `hasLiveCopy` theo hồ sơ; xóa `mergeDocuments`, `addPages`, `listDocuments`, `softDelete` công khai), `src/lib/pdf-read.ts` (`pdfPageCount`) |
| D | lưu trữ + xóa hồ sơ | `src/data/claims-repo.ts` (`archiveClaim`, `deleteCompletedClaim`) |
| E | tự dọn | mới `src/data/document-cleanup.ts`; gọi ở `src/main.tsx` và sau `importBackup` (`src/ui/BackupSection.tsx` hoặc `backup.ts`); thông báo ở `src/pages/HomePage.tsx`; dòng lần dọn ở phần dung lượng Tài khoản |
| F | danh sách + chi tiết | `src/pages/ClaimsPage.tsx`, `src/ui/OutcomeForm.tsx`, `src/ui/OutcomeUndo.tsx`, `src/ui/Timeline.tsx`, mới `src/ui/ClaimEndActions.tsx` (Lưu trữ / Xóa + xác nhận), `src/pages/HomePage.tsx` (đếm, select-none) |
| G | trình xem | mới `src/ui/DocumentViewer.tsx`; dùng ở `ClaimsPage.tsx`, `src/ui/wizard/ClaimPages.tsx` |
| H | luồng thêm/gỡ trong hồ sơ | `StepCapture.tsx`, `StepInvoices.tsx`, `ClaimPages.tsx`, `src/ui/RequirementRow.tsx` |
| I | bỏ kho + xuất hóa đơn | xóa `DocumentsPage.tsx`, `InvoiceGuidePage.tsx`, `DocumentEditor.tsx`, `DocumentFilters.tsx`, `AddDocumentBar.tsx`, `DocumentPicker.tsx`, component `DocumentCard` (giữ `useLive`, `useFilePreview`, `documentName`, `categoryLabel`); `routes.tsx`, `router.ts`, `HomePage.tsx` |
| K | trang quyền riêng tư | `public/privacy/index.html` (VI + EN: lưu trữ, xóa hồ sơ, tự dọn) |
| L | ảnh thẻ từ PDF | `src/lib/pdf-read.ts` (`readPdfPage`), `src/data/card-scan.ts` (`cardImageFromPdf`, `cardFieldsFromLines`), `src/ui/CardScan.tsx`, mới `src/ui/PdfPagePicker.tsx` |
| J | chuỗi + icon | `src/i18n/vi.ts` (mỗi task key của mình); `src/icons/archive.svg` (đã vẽ) |

Thứ tự: A, B trước; C, D dựa B; E dựa B, C; F dựa A, D; G, H dựa C; I sau H.

## Contracts
```ts
// claim-types.ts — Claim gains (unindexed; old rows read `?? null` / `?? []`):
archivedAt: number | null
archivedDocuments: { category: DocCategory; docDate: string | null; amount: number | null; amountConfirmed: boolean }[]

// claim-status.ts
export function isCompleted(c: Pick<Claim, 'status'>): boolean   // paid | rejected

// claims-repo.ts
export const STATUS_GROUPS = {
  active: ['draft', 'ready', 'submitted', 'need_info', 'approved', 'partially_approved'],
  drafting: ['draft', 'ready'],
  inProgress: ['submitted', 'need_info', 'approved', 'partially_approved'],
  rejected: ['rejected'],
  done: ['paid'],
} as const satisfies Record<string, readonly ClaimStatus[]>
export function addClaimFiles(db: AppDB, claimId: string, files: ReadonlyArray<PickedFile>,
  input: { category: DocCategory; read?: boolean }, deps?: DocumentDeps
): Promise<AddFilesResult | { ok: false; errors: Record<string, string> }>
export function removeClaimDocuments(db: AppDB, claimId: string, documentIds: ReadonlyArray<string>): Promise<ClaimResult>
export function archiveClaim(db: AppDB, claimId: string): Promise<ClaimResult>        // error.claimNotCompleted | error.claimArchived
export function deleteCompletedClaim(db: AppDB, claimId: string): Promise<RepoResult> // error.claimNotCompleted
/** Bytes and count a claim's live documents and built files hold (for the confirmations). */
export function claimStorage(db: AppDB, claimId: string): Promise<{ documents: number; bytes: number }>

// files-repo.ts — call inside a rw transaction over files + outbox
export function purgeFiles(db: AppDB, fileIds: ReadonlyArray<string>, t: number): Promise<void>

// document-cleanup.ts
export interface CleanupPlan { documents: number; bytes: number }
export function planCleanup(db: AppDB, now: number): Promise<CleanupPlan>          // read-only, for the first notice
export function cleanupDocuments(db: AppDB, now: number): Promise<CleanupPlan>     // what was removed; no-op without consent
export const CLEANUP_GRACE_MS = 24 * 60 * 60 * 1000

// pdf-read.ts
export function pdfPageCount(file: Blob): Promise<number>

// pdf-read.ts
export function readPdfPage(file: Blob, pageNumber: number): Promise<{ pages: number; encrypted: boolean; textLines: string[] }>

// card-scan.ts
export const CARD_PDF_MAX_BYTES = 20 * 1024 * 1024
export function cardImageFromPdf(file: Blob, pageNumber: number): Promise<{ image: Blob; textLines: string[] }> // JPEG <= 2000 px
export function cardFieldsFromLines(lines: readonly string[], today: string): CardFields               // text-layer path

// PdfPagePicker.tsx
export interface PdfPagePickerProps { file: Blob; pages: number; opener: HTMLElement | null; onPick(page: number): void; onCancel(): void }

// DocumentViewer.tsx
export interface DocumentViewerProps { documents: readonly DocumentRecord[]; index: number; opener: HTMLElement | null; onClose(): void }
```
Mã lỗi mới: `error.claimArchived`, `error.claimNotCompleted`. Dùng lại: `error.claimLocked`, `error.claimNotFound`,
`error.documentNotInClaim` (`claims-repo.ts:83-84`).

## Data model + migration
- `Claim.archivedAt`, `Claim.archivedDocuments` không index → không Dexie v6 (như `supplementText`). Sao lưu/payload chỉ
  thêm hai trường; bản sao lưu cũ không có → đọc `null`/`[]`.
- Không migration một lần; việc dọn là quy tắc chạy mỗi lần mở (idempotent). Bản ghi bia mộ thay cho xóa cứng.
- `approved` cũ có `approvedAmount < totalClaimed` vẫn hợp lệ.

## Failure / offline
- Mọi ghi (thêm, gỡ, xóa nháp, dọn, lưu trữ, xóa hồ sơ, ghi kết quả) trong một transaction với op outbox → `.offline` / `.resync`.
- Dọn bị ngắt giữa chừng (đóng tab): mỗi chứng từ là một transaction, lần mở sau làm tiếp.
- Trình xem đọc IndexedDB, chạy offline; chunk pdf.js trong precache (`vite.config.ts:42`).

## Risks
- R1 Mất dữ liệu không đảo ngược: gỡ, lưu trữ, xóa hồ sơ, tự dọn. Giảm thiểu: xác nhận tại chỗ có số lượng/dung lượng;
  hỏi một lần trước lần dọn đầu (QC); quy tắc dọn bảo thủ (24 h, giữ khi hồ sơ không có trên máy, giữ khi tệp còn được
  tham chiếu). Bản sao lưu cũ không khôi phục được thứ đã xóa (bia mộ thắng) — đúng thiết kế, ghi trong xác nhận.
- R2 Người dùng từng cất chứng từ ở kho để dùng sau sẽ mất chúng (đúng yêu cầu "tự xóa") — hộp báo lần đầu là chỗ duy nhất họ biết trước.
- R3 Hai thiết bị qua sao lưu: máy B lưu trữ hồ sơ X; máy A (cũ hơn) sửa X sau đó rồi xuất sao lưu → nhập vào B làm hồ
  sơ X (mới hơn) không còn `archivedAt` nhưng chứng từ vẫn là bia mộ trên B → X không ảnh, không lưu trữ. Hiếm; chấp
  nhận, X lưu trữ lại được.
- R4 Cùng ảnh ở hai hồ sơ lưu hai bản.
- R5 `approved` vào "Đang xử lý" tăng số ở Trang chủ — đúng ý chủ dự án.
- R6 Màn hình rộng: ghi "Đã chi trả"/"Từ chối", lưu trữ hay xóa xong, hồ sơ rời danh sách đang lọc; xóa thì về `#/claims`.
- R8 Thẻ nằm trên trang A4: trang dựng 2000 px làm thẻ nhỏ (khoảng 570 px), OCR ảnh kém hơn; lớp chữ thì không ảnh
  hưởng. Cắt vùng thẻ để ngoài phạm vi.
- R7 Xóa nhiều file UI + e2e `tests/e2e/documents.spec.ts` → viết lại theo hồ sơ.

## Test strategy
- Unit: `STATUS_GROUPS`/`listClaims`/`countOpenClaims`; `isCompleted`; `setStatus` approved mặc định; `addClaimFiles`;
  `removeClaimDocuments`; `deleteDraft`; `purgeFiles` (blob rỗng, bia mộ, op); sao lưu xuất/nhập bia mộ 0 byte; nhập
  bản cũ hơn không làm sống lại; `planCleanup`/`cleanupDocuments` cho từng nhánh của định nghĩa (null cũ, null mới
  < 24 h, hồ sơ đã xóa, hồ sơ không có, hồ sơ nháp/ready/need_info/đã lưu trữ, tệp ảnh thẻ, tệp trong
  `lastSubmittedFileIds`, chưa đồng ý); `archiveClaim` (giữ trường, tóm tắt, khóa reopen/undo/setStatus);
  `deleteCompletedClaim`; `pdfPageCount`.
- E2E: `claims.list.*` (5 chip, mặc định, bị từ chối), `claim-tracking.status.approved-auto`, `claims.status-text.*`,
  `document-library.view.*`, `document-library.remove.*`, `document-library.cleanup.notice*`,
  `card-scan.pdf.*` (PDF 1 trang / 3 trang, từ chối, ví thẻ), `claim-tracking.archive.*` (UI), `claim-tracking.delete-completed.*` (UI), `claims.invoice.*`, `app-shell.home.*`.
- Không có motion (ui.md).
