# Design: scan-first-claims

## 1. OCR cho hồ sơ (trọng tâm)

Dữ liệu thật: `tests/fixtures/ocr-docs.json` là đầu ra VietOCR (có `prepareForOcr`) của 6 chứng từ giả: `prescription`
(đơn thuốc), `discharge` (giấy ra viện), `dental` (phiếu điều trị nha khoa), `labresult` (phiếu kết quả xét nghiệm),
`einvoice` (hóa đơn GTGT điện tử), `receipt` (hóa đơn bán lẻ, = tests/fixtures/receipt.jpg).
Quan sát:
- Thứ tự dòng và chữ số đọc tốt; **dấu hay sai** ("Chần đoán", "Chẫn đoàn", "LÊ MẦU AN") và đôi khi mất ":"
  ("Điều trị Lấy tủy…"). ⇒ Mọi so khớp nhãn làm trên chữ đã `foldVi` (src/lib/text.ts), dấu ":" tùy chọn.
- Giá trị lấy từ **dòng gốc** sau nhãn; nhãn đứng một mình thì lấy dòng kế.
- Tiêu đề chứng từ (ĐƠN THUỐC, GIẤY RA VIỆN, HÓA ĐƠN GIÁ TRỊ GIA TĂNG…) nằm trong 4 dòng đầu; tên cơ sở thường là
  dòng 1–2, hoặc sau "Đơn vị bán hàng:".

### 1.1 Phân loại trang — `src/domain/doc-classify.ts`

```ts
export interface Classification { category: DocCategory; score: number }
export function classifyDocument(lines: readonly string[]): Classification
```
- Mỗi category có danh sách cụm từ (đã fold) với trọng số. Cụm xuất hiện trong **4 dòng đầu** được nhân 3.
- Điểm = tổng trọng số các cụm có mặt (mỗi cụm tính một lần). Lấy category điểm cao nhất; điểm < 2 → `'other'`.
- Hòa điểm: ưu tiên theo thứ tự `DOC_CATEGORIES`.
- Bảng cụm từ (trọng số):
  - `invoice`: "hoa don gia tri gia tang"(3), "hoa don dien tu"(3), "hoa don ban hang"(3), "hoa don"(1),
    "ma tra cuu"(2), "ky hieu"(1), "ma so thue"(1), "don vi ban hang"(2), "nguoi mua hang"(2), "tong tien thanh toan"(1)
  - `invoice-breakdown`: "bang ke chi phi"(3), "bang ke chi tiet"(3), "bang ke"(2)
  - `prescription`: "don thuoc"(3), "toa thuoc"(3), "ngay uong"(1), "lieu dung"(1)
  - `medical-record`: "so kham benh"(3), "phieu kham benh"(3), "ket qua kham"(2), "benh an"(2), "ly do kham"(1)
  - `lab-order`: "phieu chi dinh"(3), "chi dinh"(1)
  - `lab-result`: "ket qua xet nghiem"(3), "phieu ket qua"(2), "ket qua sieu am"(3), "ket qua chup"(2), "xet nghiem"(1)
  - `discharge`: "giay ra vien"(3), "ra vien luc"(2), "vao vien luc"(1)
  - `transfer`: "giay chuyen vien"(3), "giay chuyen tuyen"(3)
  - `surgery-cert`: "giay chung nhan phau thuat"(3), "chung nhan phau thuat"(3), "phieu phau thuat"(3)
  - `treatment-plan`: "ke hoach dieu tri"(3)
  - `dental-record`: "phieu dieu tri nha khoa"(3), "dieu tri nha khoa"(2), "so kham rang"(3)
  - `xray`: "phim x quang"(3), "x quang"(1)

Kỳ vọng với fixture: prescription→prescription, discharge→discharge, dental→dental-record, labresult→lab-result,
einvoice→invoice, receipt→invoice; `["Cảm ơn quý khách"]`→other.

### 1.2 Trích xuất hồ sơ — `src/domain/claim-extract.ts`

```ts
export interface ExtractInput { id: string; category: DocCategory; lines: string[]; docDate: string | null }
export interface ClaimSuggestion {
  type: ClaimType
  treatmentDate: string | null      // YYYY-MM-DD
  admissionDate: string | null
  dischargeDate: string | null
  facilityId: string | null
  facilityName: string | null
  diagnosis: string | null
  reason: string | null
  daysOff: number | null
  flags: ClaimFlags                  // chỉ các cờ true
}
export function extractClaim(docs: readonly ExtractInput[], facilities: readonly Facility[], today: string): ClaimSuggestion
```
So khớp trên chữ fold, giá trị lấy từ dòng gốc. Dùng `datesIn` (src/domain/card-ocr.ts) và `extractDate`
(src/domain/receipt-date.ts, đọc "Ngày 15 tháng 11 năm 2026"). Bỏ mọi ngày > `today`.
- **Ngày**:
  - `admissionDate`: ngày đầu tiên trên dòng có "vao vien"; `dischargeDate`: ngày đầu tiên trên dòng có "ra vien"
    (dòng không có ngày thì bỏ qua — vd tiêu đề "GIẤY RA VIỆN").
  - `treatmentDate`: ngày trên dòng có "ngay kham"; nếu không: `admissionDate`; nếu không: ngày sớm nhất trong `docDate`
    (hoặc `extractDate(lines)`) của trang không phải hóa đơn/bảng kê; cuối cùng ngày của hóa đơn.
- **Chẩn đoán**: giá trị sau nhãn "chan doan" (dòng có "chan doan" nhưng giá trị là phần sau nhãn và sau ":" nếu có);
  ưu tiên trang discharge > medical-record > prescription > dental-record > khác. Giữ mã ICD.
  Fixture: prescription → "J02.9 - Viêm họng cấp, không xác định"; discharge → "K35.8 - Viêm ruột thừa cấp";
  dental → "Sâu răng 36, viêm tủy".
- **Lý do** (`reason`): chẩn đoán bỏ mã ICD đầu (`^[A-Z]\d{2}(\.\d+)?\s*[-–:]\s*`), cắt ở "," hoặc ";" đầu tiên, tối đa
  60 ký tự ("Viêm họng cấp"). Không có chẩn đoán → giá trị sau "ly do kham"/"ly do vao vien"; không có → null.
- **Cơ sở**: ứng viên = 2 dòng đầu mỗi trang + giá trị sau "don vi ban hang". So với CSYT không loại trừ: fold cả hai,
  bỏ dấu câu; tên CSYT (fold) nằm trọn trong ứng viên, hoặc ứng viên nằm trọn trong tên CSYT và dài ≥ 12 ký tự → khớp;
  nhiều khớp → tên CSYT dài nhất. Khớp → `facilityId` + `facility.name`. Không khớp → ứng viên đầu tiên chứa
  "benh vien|phong kham|nha khoa|trung tam y te|bvdk|pkdk" (chữ gốc, gộp khoảng trắng) và `facilityId` null.
- **Loại hồ sơ** (`type`), theo thứ tự:
  1. Có trang `discharge`, hoặc có cả admissionDate và dischargeDate → `inpatient`; thêm chữ "san khoa|sinh mo|
     sinh thuong|de thuong|mo lay thai" → `maternity`.
  2. Có trang `dental-record`/`treatment-plan`, hoặc chữ có "nha khoa|sau rang|tuy rang|nho rang|tram rang|lay cao rang"
     → `dental`.
  3. Chữ có "mat kinh|gong kinh|do thi luc|kinh can|kinh thuoc" → `optical`.
  4. Còn lại → `outpatient`.
- **Số ngày nghỉ**: regex trên chữ fold `nghi (om |benh |ngoi )?(\d{1,2}) ngay` → số (discharge fixture: 10); không có → null.
- **Tình huống** (chỉ đặt true): `surgery` = trang `surgery-cert` hoặc chữ "phau thuat"; `transfer` = trang `transfer`
  hoặc "chuyen vien|chuyen tuyen"; `multiDayTreatment` = type inpatient/maternity; `rootCanalOrExtraction` =
  "lay tuy|dieu tri tuy|chua tuy|nho rang"; `publicFacility` = tên cơ sở (fold) khớp
  `benh vien .*(trung uong|tinh|thanh pho|quan|huyen)|trung tam y te|^bv (trung uong|tinh)` và không chứa
  "quoc te|tu nhan|hong ngoc|vinmec|tam anh|medlatec|hoan my|thu cuc|fv".

### 1.3 Hàng đợi đọc — `ocr-queue.ts` / `documents-repo.ts`

- `addFiles(db, files, { personId, category, read?: boolean })`: `read: true` → `ocrStatus: 'pending'` với mọi category
  (mặc định như cũ: chỉ hóa đơn). Luồng hồ sơ dùng `category: 'other', read: true`.
- PDF có lớp chữ và `read: true`: đọc ngay; category 'other' → phân loại; như cũ với hóa đơn.
- `OcrResult` thêm `category?: DocCategory`; `applyOcrResult` ghi category khi có.
- Queue: sau khi có `lines`: `doc.category === 'other'` → `classifyDocument(lines).category`; category cuối là invoice →
  `readLines` (candidates + date); khác → `{ text, candidates: [], date: extractDate(lines, today) }`.
- `listPendingOcr` lấy mọi category đang `pending`.

### 1.4 Chuẩn bị hồ sơ — `src/data/claim-prepare.ts`

```ts
export async function prepareClaim(db: AppDB, claimId: string, facilities: readonly Facility[], today: string): Promise<ClaimResult>
export async function readingProgress(db: AppDB, claimId: string): Promise<{ total: number; pending: number }>
```
- Chứng từ sống của claim; `lines = ocrText.split('\n')`; `extractClaim`; một `updateClaim` với các trường tìm được
  (null → không ghi) + `flags` (gộp với cờ cũ) + `wizardStep: 2`. `daysOff` null → không ghi.
- type optical mà người không phải `employee` → `outpatient`.
- Hóa đơn giữ `amountConfirmed: false`; trang kiểm tra cho xác nhận (StepInvoices có sẵn).

## 2. Luồng hồ sơ 3 bước

`WizardStep` vẫn là số; nghĩa mới: 0 = Chụp chứng từ, 1 = Đọc, 2 = Kiểm tra & nộp. Giá trị cũ 3–5 hiển thị là 2.
`validatePatch` vẫn nhận 0–5.

- **Bước 0 — Chụp** (`src/ui/wizard/StepCapture.tsx`): chip chọn người (mặc định nhân viên), "Chụp ảnh" (camera,
  `capture="environment"`) và "Chọn ảnh/PDF" (`multiple`, image/*, application/pdf). Tệp đầu tiên → `createDraft`
  (type `outpatient` tạm) rồi `replacePath('/claims/<id>/edit')`; mọi tệp → `addFiles(..., { personId, category: 'other',
  read: true })` + `attachDocuments`. Danh sách trang (ảnh nhỏ, nút xóa = `detachDocuments` + `softDelete`).
  Nút chính "Đọc chứng từ" (cần ≥1 trang) → bước 1.
- **Bước 1 — Đọc** (`StepReading.tsx`): model chưa sẵn → `OcrModelBanner` (offer riêng cho hồ sơ). Gọi
  `startOcrQueue()`; poll `readingProgress` mỗi 1 s; hiện "Đã đọc x/y trang" + progress. `pending === 0` →
  `prepareClaim` → bước 2. Nút phụ "Bỏ qua, tự điền" → bước 2.
- **Bước 2 — Kiểm tra & nộp** (`StepCheck.tsx`): một trang: select loại hồ sơ; `StepTreatment` (có sẵn); `StepInvoices`;
  `StepDocuments` (thêm select đổi category của từng chứng từ qua `updateDocument`, nút "Chụp thêm" → bước 0);
  rồi `StepReview` (dựng PDF + gửi). Trường sửa → lưu sau 500 ms (`updateClaim`). Nút "Đọc lại từ chứng từ" → `prepareClaim`.
- Rộng (lg): danh sách 3 bước bên trái, ChecksPanel bên phải như cũ.

## 3. Dữ liệu cá nhân tối giản

Giấy yêu cầu dùng: NĐBH (họ tên, ngày sinh, hạng, bên mua bảo hiểm, số HĐ, điện thoại → của nhân viên khi trống);
nhân viên (họ tên, mã NV, chức danh, email, ngân hàng). Ví thẻ dùng số thẻ, hiệu lực.

| Trường | Nhân viên | Người thân |
|---|---|---|
| fullName, dateOfBirth, tier, policyholderName, contractCode, cardNumber, cardValidFrom/To | ✓ | ✓ |
| relation, memberType | (cố định) | ✓ |
| phone, email, employeeCode, jobTitle, bank | ✓ | ✗ |
| idNumber, address | ✗ | ✗ |

- `PersonForm` chỉ hiện trường theo bảng. `savePerson`/`createAccount` ghi `null` cho trường ✗.
- DB `version(5)` + `.upgrade`: mọi person `idNumber = null, address = null`; dependent: `phone, email, employeeCode,
  jobTitle, bank = null`. Kiểu `Person` giữ các trường (nullable) để đọc bản sao lưu cũ.
- `CardFields` bỏ `idNumber`, `employeeCode`.

## 4. Trang người & cơ sở y tế

- `PersonEdit`: CardScan → nút "Quyền lợi" (người đã lưu) → form → xóa.
- `FacilitiesPage`: bỏ IconButton "Cơ sở loại trừ" khỏi khu kết quả. Cuối khu bộ lọc (sheet trên mobile, cột trái khi
  rộng): liên kết nhỏ "Tra cứu cơ sở loại trừ" (`v=blacklist`). Đang xem loại trừ: cảnh báo như cũ + nút nhỏ
  "Về cơ sở bảo lãnh" ngay trên danh sách.

## 5. Thực thi

Opus lập kế hoạch và review; mỗi nhóm trong tasks.md giao một subagent Haiku 5.5 (effort low), TDD, chỉ sửa tệp ghi
trong task. Nhóm 1, 2, 3 độc lập (song song); 4 sau 3; 5 sau 4.
