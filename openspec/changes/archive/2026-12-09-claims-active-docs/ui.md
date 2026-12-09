# UI — claims-active-docs

BR wireframes: none (feature lane, owner's request in `proposal.md`). Rules: `~/.claude/skills/orchestra/references/wireframes-motion.md`.
Style/palette/type: `knowledge/ui/` — existing tokens only (`bg-surface`, `bg-surface-2`, `text-ink`, `text-ink-muted`,
`text-fluid-*`, `px-gutter`, `min-h-11`, `rounded-xl`, accent ring, danger red as in `ClaimsPage.tsx`).
Icons (`knowledge/ui/icons.md`): existing `close`, `chevron-left`, `chevron-right`, `trash`, `ocr-run`, `download`; new
`archive` (`src/icons/archive.svg`, box with lid and handle, checked on the icon sheet). UX rules applied (ui-ux-pro-max `--domain ux`): modal dialog focus (move in, trap, Esc, return to opener),
visible focus ring on every dialog control, image `max-width: 100%` / `object-contain`, alt text per page.

## Screens

### W1 Claim list — status groups (claims.list.*, claims.status-text.*)
Components: `ClaimsPage` (existing). Chips `GROUPS = ['active', 'drafting', 'inProgress', 'rejected', 'done']`, default `active`.
Narrow (360):
```
Hồ sơ                         [+ Tạo hồ sơ]
[Đang hoạt động*] [Đang soạn] [Đang xử lý]
[Bị từ chối] [Đã xong]                                    chips wrap, aria-pressed, select-none
Người [Tất cả người v]                                    (only when > 1 person; unchanged)
┌──────────────────────────────┐   whole row <a> select-none
│ Nguyễn Văn A · Ngoại trú     │
│ 15/11/2026                   │
│ 750.000 đ                    │
│ Được duyệt                   │
│ ⏰ Quá thời hạn phản hồi 7…  │
│ Đã lưu trữ                   │   only when archivedAt set, text-ink-muted, select-none
└──────────────────────────────┘
```
Wide (1280): list pane left (20rem), detail right — unchanged grid.
Focus order: Tạo hồ sơ · chips (left→right) · person select · rows.
States: W1a no claims at all and chip `active` → "Chưa có hồ sơ nào." · W1b active empty but claims exist (or
another chip / person filter empty) → "Không có hồ sơ phù hợp bộ lọc." (existing key) · W1c wide: after recording
`paid` or `rejected`, or archiving, the row may leave the current chip's list; the detail stays open on `#/claims/:id`.
W1d after deleting a claim the route goes to `#/claims` (narrow: list; wide: "Chọn một hồ sơ…").

### W2 Claim detail — status, documents, outcome (claim-tracking.status.*, document-library.view.*)
Components: `ClaimDetail` (existing), `OutcomeForm` (existing), `Timeline` (existing), `DocumentViewer` (new).
Narrow (360):
```
[< Quay lại]
Ngoại trú
Nguyễn Văn A
Đã gửi                         <- select-none
⏰ Quá thời hạn phản hồi …     <- select-none
summary dl (selectable)
Chứng từ
4 chứng từ trong hồ sơ
┌────┐┌────┐┌────┐             grid-cols-3 (min-[480px]:4), each a <button> thumb 3:4 + name under it
│img ││img ││img │             aria-label "Xem {documentName}"
└────┘└────┘└────┘
Hóa đơn 1 …
┌ Ghi kết quả từ email ───────┐
│ Kết quả [Được duyệt v]      │
│ Số tiền được duyệt          │  approved: read-only line, no input
│ 750.000 đ (bằng tổng yêu cầu)│
│ [Lưu kết quả]               │
└─────────────────────────────┘
Dòng thời gian: date + status label select-none; note and amount selectable
```
Completed claim (paid or rejected), below the actions — `ClaimEndActions` (new, `src/ui/ClaimEndActions.tsx`):
```
[archive Lưu trữ hồ sơ]  [trash Xóa hồ sơ]        (Lưu trữ hidden once archived; both hidden unless completed)
  ┌ confirm (inline, role=group, aria-label = the button label) ──────────┐
  │ Lưu trữ: "Xóa 6 chứng từ và tệp đã dựng (4,2 MB), chỉ giữ thông tin   │
  │ hồ sơ và dòng thời gian. Không khôi phục được, kể cả từ bản sao lưu." │
  │ rejected adds: "Hồ sơ sẽ không nộp lại được nữa."                     │
  │ [archive Lưu trữ] [x Hủy]                                             │
  │ Xóa: "Xóa hẳn hồ sơ này, dòng thời gian và 6 chứng từ (4,2 MB).       │
  │ Không khôi phục được." (+ rejected line) [trash Xóa hẳn] [x Hủy]      │
  └───────────────────────────────────────────────────────────────────────┘
```
Archived claim detail: under the status "Đã lưu trữ ngày 09/12/2026" (select-none); no "Sửa và nộp lại", no "Sửa kết
quả", no outcome form; the documents section becomes the summary list (no thumbnails, no viewer):
```
Chứng từ (đã xóa ảnh khi lưu trữ)
• Hóa đơn · 15/11/2026 · 300.000 đ
• Đơn thuốc · 15/11/2026
```
Wide (1280): same column in the right pane.
OutcomeForm `partially_approved`: the existing amount input + reason (unchanged).
Focus order: back · actions · end actions (Lưu trữ, Xóa) · documents thumbs · outcome form · timeline. Confirm: focus
moves to the confirm button on open, back to the opener on Hủy (pattern of `OutcomeUndo`); after archive focus goes to
the detail title (`#claim-detail-title`, tabIndex -1).
States: W2a no documents → "Chưa có chứng từ" (existing) · W2b thumbnail loading → empty `bg-surface` box ·
W2c offline → works · W2d busy → confirm buttons disabled · W2e repo error → `role=alert` under the actions.
W2f delete draft (existing inline confirm, `claim.list.deleteConfirm` reworded): "Xóa hồ sơ nháp này cùng 3 chứng từ
(2,1 MB)? Ảnh đã chụp sẽ bị xóa, không khôi phục được." — without documents: "Xóa hồ sơ nháp này? Không khôi phục được."
Buttons unchanged ([trash Xóa hồ sơ] [x Hủy]).

### W3 Document viewer (document-library.view.*)
Components: `DocumentViewer` (new, `src/ui/DocumentViewer.tsx`), native `<dialog>` opened with `showModal()`.
Narrow (360): full screen (`inset-0 h-dvh w-full max-w-none m-0`, `bg-surface`, safe-area padding).
```
┌──────────────────────────────────┐
│ Hóa đơn 1 · 15/11/2026      [ X ]│  title h2 (documentName), close IconButton "Đóng"
│ 750.000 đ                        │  amount only for invoices with an amount
├──────────────────────────────────┤
│                                  │
│        page image (contain)      │  img alt "Trang {n}", max-w-full, flex-1, overflow-auto
│                                  │
├──────────────────────────────────┤
│ [<]   Trang 1 / 3 · CT 2 / 4  [>]│  prev/next step through all pages of all documents
└──────────────────────────────────┘
```
Wide (1280): centred dialog `max-w-3xl w-[calc(100%-4rem)] max-h-[90dvh] rounded-xl`, backdrop `bg-black/60`;
same inner layout.
Paging: the viewer pages through every page of the claim's documents in display order (images: one page per file;
PDF: each page rendered at long edge 1600 px). Header shows the current document. `ArrowLeft`/`ArrowRight` page.
Focus order: close · image region (not focusable) · prev · next. On open focus goes to close; Esc / close / backdrop
click closes; focus returns to the thumbnail that opened it.
Accessible names: dialog `aria-labelledby` the title; close "Đóng" (`common.close`); prev "Trang trước"; next
"Trang sau" (new keys, e.g. `documents.viewer.previous` / `documents.viewer.next`); counter `aria-live="polite"`.
States: W3a page loading → "Đang tải ảnh" (existing `documents.page.loading`) · W3b file missing / PDF unreadable →
"Không mở được trang này." in place of the image, paging still works · W3c offline → works.

### W4 Check step — pages, invoices, requirements (document-library.remove.*, document-ocr.queue.failure)
Components: `ClaimPages`, `StepInvoices`, `RequirementRow`, `DocumentPicker` (existing, changed).
```
Chứng từ đã chụp
┌────┐┌────┐
│img │ │img │   thumbnail is a button → DocumentViewer (pages of this claim)
│Đọc không được│
│[ocr-run Đọc lại]│   only when ocrStatus = failed and documents editable
│[Loại v]          │
│[trash]           │ → inline confirm replaces it: "Xóa trang này khỏi hồ sơ?" [trash Xóa] [x Hủy]
└────┘└────┘
Hóa đơn: [Chụp hóa đơn] [Tải ảnh hóa đơn]          ("Chọn từ kho" removed)
         each invoice: … [trash Xóa hóa đơn] (was "Gỡ về kho") → same inline confirm
Requirement row: [Chụp] [Chọn ảnh]                  ("Chọn từ kho" removed); remove → same inline confirm
```
Invoice row (`InvoiceRow`, task 8.5) — fields under the amount:
```
Số tiền hóa đơn 1  [ 2.718.900      ]   Cần xác nhận
Số tiền đọc được:  [2.718.900*] [2.500.000]      only when unconfirmed and > 1 candidate; * = aria-pressed
                    có nhãn tổng tiền  không rõ nhãn
Ngày hóa đơn 1     [ 15/11/2026 📅 ]               <input type="date">, label for=, saved on change/blur
[check Xác nhận 2.718.900 đ] [trash Xóa hóa đơn]
```
"Ảnh có thể mờ" badge (`text-fluid-sm`, amber text `text-amber-700 dark:text-amber-400` on `bg-surface`, rounded-md,
select-none) on: page card under the thumbnail, invoice row next to "Cần xác nhận", requirement-row thumbnail caption,
viewer header after the document name. Add notices list "{name} có thể không đủ rõ để đọc." per low-resolution file.
Focus order in an invoice row: enlarge · amount · suggestion buttons · date · confirm · remove.
Confirm group: `role="group"`, `aria-label` = the remove button's label; focus moves to "Xóa" on open and back to the
remove button on "Hủy" (pattern of `OutcomeUndo`).
States: W4a duplicate in the same claim → existing "đã có" notice; the same image in another claim is accepted.
W4b claim locked → existing `error.claimLocked` alert.

### W5 Trang chủ (app-shell.home.*, claims.invoice.*, document-library.cleanup.*)
Shortcuts left: Thẻ bảo hiểm · Tạo hồ sơ · Quyền lợi. Removed: "Xuất hóa đơn", "Chứng từ".
Summary lines ("Hạng 2", "n hồ sơ đang xử lý", "n hồ sơ quá hạn phản hồi") are `select-none`; the holder name stays selectable.
Cleanup notices, between the summary card and the shortcuts:
```
┌ (first time, nothing deleted yet; role=region aria-labelledby) ──┐
│ Chứng từ cũ không thuộc hồ sơ nào                                │  h3
│ Có 5 chứng từ cũ không thuộc hồ sơ nào (12,3 MB). Ứng dụng sẽ    │
│ tự xóa chúng; đã xóa thì không khôi phục được.                   │
│ [download Sao lưu trước]  [trash Xóa ngay]                       │  Sao lưu trước → #/account (backup section)
└──────────────────────────────────────────────────────────────────┘
┌ (after an automatic cleanup removed n > 0; role=status) ─────────┐
│ Đã tự xóa 3 chứng từ cũ không thuộc hồ sơ nào.          [x Đóng] │
└──────────────────────────────────────────────────────────────────┘
```
Focus order: notice buttons before the shortcuts. "Xóa ngay" busy → disabled; done → the first box is replaced by the
status line. The first box returns on every start until "Xóa ngay" is chosen — on every device, also a new one (no
implicit consent).
Restore result in Tài khoản → Sao lưu (existing status line, extra sentence): without consent "Có 2 chứng từ cũ không
thuộc hồ sơ nào; xem Trang chủ." · with consent "Đã tự xóa 2 chứng từ cũ không thuộc hồ sơ nào." 

### W6 Tài khoản — storage section (document-library.cleanup.log)
Under the existing storage lines: "Lần tự dọn gần nhất: 09/12/2026 · 3 chứng từ" (hidden before the first cleanup).

### W7 Card section — PDF (card-scan.pdf.*)
Components: `CardScan` (existing; pick input now `accept="image/*,application/pdf"`), `PdfPagePicker` (new, native
`<dialog>`, same frame as W3: full screen narrow, centred `max-w-3xl` wide). Only for PDFs with more than one page.
```
┌──────────────────────────────────┐
│ Chọn trang có thẻ           [ X ]│  close = Hủy
├──────────────────────────────────┤
│        rendered page (contain)   │  alt "Trang {n}", rendered at 1600 px for display
├──────────────────────────────────┤
│ [<]        Trang 1 / 3        [>]│
│ [check Dùng trang này]  [x Hủy]  │
└──────────────────────────────────┘
```
Hint under the card buttons: "Có thể chọn ảnh hoặc tệp PDF thẻ điện tử." Focus: on open "Dùng trang này"; Esc = Hủy;
focus returns to "Chọn ảnh" (the pick button). States: W7a rendering → "Đang tải ảnh" · W7b refused (password, damaged,
> 20 MB) → `role=alert` in the card section, previous card kept · W7c one-page PDF → no dialog, stored at once ·
W7d offline → works. Icons: existing `check`, `close`, `chevron-left`, `chevron-right`. Card wallet, person page
thumbnail, claim wizard and document viewer are unchanged (the stored card is a JPEG; cards are not claim documents).

## Motion

| id | trigger | element | property: from → to | duration | easing | delay / stagger | interrupt | reduced motion | intent |
|---|---|---|---|---|---|---|---|---|---|
| — | viewer open/close, page change, confirm show | — | instant swap, no animation | — | — | — | — | same | no PO motion intent |

New motion tokens in this change: — (`knowledge/ui/motion.md` not needed; no motion rows)
