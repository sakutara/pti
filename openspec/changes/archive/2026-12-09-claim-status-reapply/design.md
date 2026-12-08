# Design — claim-status-reapply

## Context
- Vòng đời: `src/domain/claim-status.ts` `CLAIM_TRANSITIONS` (`rejected: []`, `approved|partially_approved: ['paid']`,
  `need_info: ['submitted','rejected']`). `setStatus` (`src/data/claims-repo.ts:323`) chỉ đi tiến, ghi 1 `claimEvents`.
- Form kết quả `src/ui/OutcomeForm.tsx`: lý do chỉ cho `partially_approved | rejected`; `need_info` không có ghi chú.
- Bổ sung: `accessOf('need_info') = 'documents'` (`src/pages/ClaimWizard.tsx:84`) — chỉ thêm ảnh; `buildClaimFiles`
  (`src/data/send-claim.ts:311`) trả `build.noNewPhotos` khi không có ảnh mới; tiêu đề "[Bổ sung] " (`src/domain/email.ts:105`).
- App không reply Gmail thread (`src/lib/gmail.ts:7`).

## Goals / Non-goals
- Goals: (G1) sửa kết quả ghi nhầm; (G2) bổ sung bằng văn bản + sửa trường, gửi lại không cần ảnh mới;
  (G3) hồ sơ bị từ chối mở lại để sửa theo lý do và nộp lại.
- Non-goals: nộp lại sau duyệt một phần (Q3); sửa nội dung email đã gửi; đổi loại hồ sơ/người được BH sau khi đã gửi.

## Decisions
1. **Hoàn tác thay vì mở rộng bảng chuyển trạng thái.** Ghi nhầm được sửa bằng `undoOutcome`: quay về trạng thái
   trước kết quả gần nhất, xóa mềm sự kiện đó, khôi phục `approvedAmount`/`rejectionReason` từ sự kiện của trạng thái
   trước. Một quy tắc cho mọi kết quả, bảng chuyển trạng thái giữ đúng nghiệp vụ. `submitted` không hoàn tác được (email đã đi).
2. **`rejectionReason` = ghi chú của PTI cho kết quả hiện tại** (lý do từ chối/duyệt một phần, hoặc nội dung yêu cầu
   bổ sung). Không đổi tên cột (đã nằm trong payload sync/backup). Xóa về `null` khi gửi lại; lịch sử còn trong note sự kiện.
3. **Nộp lại = `rejected → draft`** qua `reopenClaim`; tái dùng nguyên luồng draft → dựng tệp → ready → gửi. Dấu hiệu
   "nộp lại" suy ra, không thêm cột: `status ∈ {draft, ready} && submittedAt !== null`.
4. **Văn bản bổ sung** là cột mới `Claim.supplementText: string | null` (không index → không cần Dexie version; bản ghi
   cũ đọc `?? null`). Vào thân email khi bổ sung/nộp lại; xóa về `null` khi gửi, nội dung lưu ở note sự kiện `submitted`.

5. **Tệp đã dựng không được cũ** (TL Q1, đồng ý đề xuất TL). Repo helper nội bộ `discardBundle(db, claim, t)` chạy
   trong transaction của thay đổi: xóa mềm từng file của `bundleFileIds` (op `file.delete`, như `storeClaimBundle`
   `src/data/files-repo.ts:144`), đặt `bundleFileIds = []`. Gọi khi: `setStatus(…, 'need_info')`; `undoOutcome` có
   `previous === 'need_info'`; `reopenClaim`; trong `need_info`: `updateClaim` có thay đổi thật ngoài `wizardStep` và
   `supplementText` (theo `changesClaim`), `attachDocuments`/`detachDocuments`. Chỉ đổi `supplementText` không xóa
   (thân email dựng lúc gửi). SendSteps chỉ hiện khi có bundle (`loadBundleFiles` hiện trả null khi ≠ 2 tệp — 2.5
   nới thành 1 hoặc 2). Hồ sơ `submitted` không dùng bundle nên hoàn tác `need_info → submitted` không cần khôi phục.
   Bổ sung (task 2.7, `src/data/documents-repo.ts` `afterClaimedDocumentChanged`): trong `need_info`, thay đổi thật
   trên chứng từ đã gắn hồ sơ cũng gọi `discardBundle` trong cùng transaction — sửa hóa đơn (`updateDocument`), xác
   nhận số tiền (`confirmAmount`), kết quả OCR (`applyOcrResult`) và thêm trang (`addPages`). Không đổi giá trị
   (`documentChanged` false) thì giữ tệp; trạng thái khác chỉ tính lại tổng tiền. Gộp/xóa chứng từ đã gắn bị từ chối
   (`error.documentInClaim`) nên đi qua `detachDocuments`.
6. **Bản gốc khi nộp lại** (TL Q2): giữ `originalsSubmittedAt` (giấy tờ gốc vẫn ở PTI); đổi `isOverdue`
   (`src/domain/working-days.ts:86`) đếm từ `max(submittedAt, originalsSubmittedAt)` cho hồ sơ cần bản gốc (vẫn không
   đếm khi chưa nộp bản gốc). Xóa ngày thì hồ sơ hiện "Chưa nộp bản gốc" sai và không bao giờ quá hạn; giữ nguyên thì
   bị tính quá hạn từ ngày nộp gốc cũ. Sửa này cũng đúng cho lần gửi bổ sung `need_info`.
7. **"Sửa và nộp lại" không có hộp xác nhận** (chủ dự án quyết 2026-12-08, từ chối đề xuất thêm confirm). Bấm là
   `reopenClaim` ngay. Mở lại không hoàn tác được (`UNDOABLE` không có `draft`), nhưng chưa gửi gì nên chỉ tốn công:
   hồ sơ ở `draft` với `submittedAt` cũ, lý do từ chối vẫn hiện ở bước Kiểm tra. Chấp nhận.

## Module boundaries (TL chia task theo dòng này)
| # | phần | files |
|---|---|---|
| A | domain (thuần, unit test) | `src/domain/claim-status.ts`, `src/domain/claim-types.ts`, `src/domain/email.ts`, `src/domain/working-days.ts` |
| B | data | `src/data/claims-repo.ts`, `src/data/send-claim.ts` |
| C | chi tiết claim | `src/pages/ClaimsPage.tsx`, `src/ui/OutcomeForm.tsx`, mới `src/ui/OutcomeUndo.tsx`, `src/i18n/vi.ts` |
| D | wizard | `src/pages/ClaimWizard.tsx`, `src/ui/wizard/StepCheck.tsx`, `src/ui/wizard/StepReview.tsx`, mới `src/ui/wizard/SupplementPanel.tsx` |
A trước; B sau A; C và D song song sau B (D chạm `vi.ts` → gộp key i18n vào task C hoặc làm tuần tự).

## Contracts
```ts
// A — src/domain/claim-types.ts
interface Claim { /* … */ supplementText: string | null }   // văn bản bổ sung/giải trình chưa gửi

// A — src/domain/claim-status.ts
CLAIM_TRANSITIONS.rejected = ['draft']                        // chỉ reopenClaim dùng; OutcomeForm không liệt kê draft
export const UNDOABLE: readonly ClaimStatus[] = ['need_info', 'approved', 'partially_approved', 'rejected', 'paid']
export interface UndoTarget { eventId: string; previous: ClaimStatus; approvedAmount: number | null; rejectionReason: string | null }
/** events: sự kiện sống của claim, cũ trước. Run = chuỗi sự kiện cuối có status === current; eventId = sự kiện đầu run
 *  (sự kiện ghi nhầm; sự kiện bản gốc trong run giữ nguyên). previous = status sự kiện ngay trước run, phải thỏa
 *  canTransition(previous, current). Khôi phục từ sự kiện đầu của run trước: amount nếu previous ∈ {approved,
 *  partially_approved}; note (rỗng → null) nếu previous ∈ {need_info, partially_approved, rejected}; còn lại null.
 *  null khi current ∉ UNDOABLE hoặc không đủ sự kiện. */
export function undoTarget(current: ClaimStatus, events: readonly ClaimEvent[]): UndoTarget | null
export type SubmissionKind = 'first' | 'supplement' | 'reapply'
export function submissionKind(c: Pick<Claim, 'status' | 'submittedAt'>): SubmissionKind
//   need_info → supplement; draft|ready với submittedAt !== null → reapply; còn lại first
// validateOutcome: need_info KHÔNG bắt buộc lý do (Q1); field lỗi vẫn 'rejectionReason'.

// A — src/domain/email.ts
// subject: supplement → "[Bổ sung] ", reapply → "[Nộp lại] ".
// body: dòng 3 "Bổ sung hồ sơ…" / "Nộp lại hồ sơ…" / "Gửi hồ sơ…"; khi supplementText khác rỗng và kind ≠ first,
// chèn "Thông tin bổ sung:" + văn bản ngay sau dòng 3 (trước thông tin người BH) để bị cắt sau cùng khi rút gọn mailto.

// B — src/data/claims-repo.ts
export async function undoOutcome(db: AppDB, claimId: string): Promise<ClaimResult>
//   1 transaction (claims, claimEvents, outbox): sự kiện → deleted:1; claim → {status: previous, approvedAmount,
//   rejectionReason}; op claim.upsert + claimEvent.upsert. Lỗi: error.claimNotFound, error.undoUnavailable.
export async function reopenClaim(db: AppDB, claimId: string): Promise<ClaimResult>
//   chỉ từ rejected; claim → {status: 'draft', wizardStep: 2, bundleFileIds: []} (discardBundle), giữ rejectionReason/
//   submittedAt/lastSubmittedFileIds/originalsSubmittedAt; sự kiện 'draft' note "Mở lại để nộp lại".
//   Lỗi: error.statusTransitionInvalid.
// ClaimPatch += 'supplementText'. updateClaim: draft|ready mọi field; need_info mọi field TRỪ 'type' (→ error.claimLocked).
// StatusFields += 'supplementText'. deleteDraft: submittedAt !== null → { status: 'error.claimSent' }.

// B — src/data/send-claim.ts
// Khi ghi submitted (Gmail, markSubmittedAfterSend, mailto): fields thêm { supplementText: null, rejectionReason: null,
// approvedAmount: null }; event note = supplementText đã trim hoặc ''.
// buildClaimFiles need_info: không có ảnh mới mà supplementText khác rỗng → bundle chỉ có giấy yêu cầu
// (bundleFileIds = [form]); không ảnh mới và không văn bản → 'build.noNewPhotos'. reapply: bundle đầy đủ như lần đầu.

// D — src/pages/ClaimWizard.tsx
export type Access = 'full' | 'supplement' | 'none'           // 'documents' → 'supplement'
// need_info → 'supplement': bước 0 (ảnh) và các trường bước Kiểm tra trừ loại hồ sơ; bước Đọc không ghi đè trường.
```

## Data model
Không bump Dexie (cột không index). Đọc an toàn: mọi chỗ đọc `supplementText` dùng `?? null`. Sync/backup gửi cả
bản ghi claim nên không cần sửa (không có whitelist trường — đã grep `lastSubmittedFileIds` trong `src/`).

## Offline / sync
Mọi ghi (undo, reopen, sửa văn bản) chạy offline, op outbox cùng transaction. Hai máy cùng sửa: LWW theo `updatedAt`
như hiện có; sự kiện xóa mềm đồng bộ qua `claimEvent.upsert` (`listClaimEvents` đã lọc `deleted`).

## Risks
- Hoàn tác `need_info` khi đã thêm ảnh bổ sung: ảnh vẫn gắn hồ sơ `submitted`; lần bổ sung sau vẫn tính đúng nhờ
  `lastSubmittedFileIds`. Chấp nhận.
- Mailto bị cắt dài (`composeEmail` cắt đuôi thân thư): văn bản đặt ngay sau dòng 3 nên chỉ bị cắt khi rất dài;
  app chưa có thông báo "đã rút gọn" — StepReview hiện gợi ý "Văn bản dài, nên gửi qua Gmail" khi > 1000 ký tự. Gmail không cắt.
- `buildAttachments` ném `RangeError` khi `items` rỗng (`src/lib/attachments-pdf.ts:147`): nhánh form-only KHÔNG gọi
  nó, chỉ dựng giấy yêu cầu và lưu một tệp bundle; SendSteps phải chịu được bundle 1 tệp.
- Main spec `claims` "Claim wizard" vẫn là bản 6 bước vì `scan-first-claims` chưa archive; change này cố ý không sửa
  requirement đó để tránh xung đột.

## Test strategy
- Unit: `tests/unit/claim-status.test.ts` (undoTarget: rejected←submitted, rejected←need_info khôi phục note,
  paid←partially_approved khôi phục amount+note, run có sự kiện bản gốc, thiếu sự kiện → null; submissionKind),
  `claims-repo.test.ts` (undoOutcome, reopenClaim, updateClaim need_info, deleteDraft từ chối), `email.test.ts`
  (tiền tố + văn bản), send-claim tests (form-only supplement, xóa supplementText khi gửi).
- E2E (`tests/e2e/claims.spec.ts`): (1) ghi nhầm Từ chối → Sửa kết quả → ghi Chấp nhận; (2) need_info có nội dung →
  viết văn bản, không ảnh → dựng tệp → gửi mailto → submitted; (3) rejected → Sửa và nộp lại → lý do hiện ở bước Kiểm
  tra → gửi → tiêu đề "[Nộp lại]". Thêm 360 px cho (1).
