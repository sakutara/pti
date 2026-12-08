# UI — claim-status-reapply

BR wireframes: none (feature lane, owner's request in `proposal.md`). Rules: `~/.claude/skills/orchestra/references/wireframes-motion.md`.
Style/palette/type: `knowledge/ui/` (existing tokens only: `bg-surface-2`, `text-ink`, `text-ink-muted`, `text-fluid-*`,
`min-h-11`, danger red as in `ClaimsPage.tsx`). Icons: `undo` (new, `src/icons/undo.svg`), `claim-add`, `status-edit`.

## Screens

### W1 Claim detail — outcome correction and notes (claim-tracking.correct.*, status.need-info-request)
Components: `ClaimDetail` (existing) · `OutcomeUndo` (new, `src/ui/OutcomeUndo.tsx`) · `OutcomeForm` (existing, need_info gets the note field)
Narrow (360):
```
[< Quay lại]
Ngoại trú · Nguyễn Văn A
Từ chối
┌ Lý do từ chối ─────────────────┐   (need_info: "PTI yêu cầu bổ sung")
│ Thiếu chỉ định xét nghiệm      │   bg-surface-2, rounded-xl, p-4
└────────────────────────────────┘
[claim-add Sửa và nộp lại]          (rejected only; need_info keeps "Bổ sung chứng từ và gửi lại")
[undo Sửa kết quả]                  (when undoTarget != null)
  ┌ confirm (inline, role=group) ──┐
  │ Hoàn tác "Từ chối", quay về    │
  │ "Đã gửi"?                      │
  │ [undo Hoàn tác] [x Hủy]        │
  └────────────────────────────────┘
summary dl · documents · OutcomeForm · Timeline
```
Wide (1280): same column in the right pane (list left), max width unchanged.
OutcomeForm with need_info selected: textarea label "Nội dung PTI yêu cầu bổ sung (không bắt buộc)".
Focus order: back · actions (Sửa và nộp lại, Sửa kết quả) · confirm buttons (focus moves to "Hoàn tác" on open, back to
"Sửa kết quả" on Hủy) · OutcomeForm. After undo succeeds, focus goes to the OutcomeForm status select (`#outcome-status`).
Accessible names: the visible labels; confirm group `aria-label="Sửa kết quả"`.
States: W1a undo unavailable → button hidden · W1b busy → buttons disabled · W1c offline → works, no notice ·
W1d error → `role=alert` text under the actions (existing pattern).

### W2 Check step — supplement / reapply panel (claim-submission.supplement.*, claim-tracking.reapply.*)
Components: `SupplementPanel` (new, `src/ui/wizard/SupplementPanel.tsx`) at the top of `StepCheck`; `StepReview` messages.
Shown when `submissionKind(claim) !== 'first'`.
Narrow (360):
```
┌ Lý do từ chối / PTI yêu cầu bổ sung ┐   (hidden when rejectionReason is null)
│ Thiếu chỉ định xét nghiệm           │
└─────────────────────────────────────┘
Thông tin bổ sung (gửi kèm trong email)
┌─────────────────────────────────────┐
│ textarea rows=4                     │   saved on blur via updateClaim({supplementText})
└─────────────────────────────────────┘
need_info: "Loại hồ sơ không đổi được khi bổ sung." (type select disabled)
... existing check fields, documents, review, send ...
```
Wide: same, inside the wizard's existing column.
Focus order: panel textarea comes before the first check field. Label `for` the textarea.
States: W2a text > 1000 chars → muted hint "Văn bản dài, nên gửi qua Gmail" · W2b build with nothing new →
alert "Thêm ảnh mới hoặc viết thông tin bổ sung" · W2c reapply draft → review note "Nộp lại: gửi đầy đủ giấy yêu cầu và chứng từ."

## Motion

| id | trigger | element | property: from → to | duration | easing | delay / stagger | interrupt | reduced motion | intent |
|---|---|---|---|---|---|---|---|---|---|
| — | confirm panel open/close, panel show | — | instant swap, no animation | — | — | — | — | same | no PO motion intent |

New motion tokens in this change: — (`knowledge/ui/motion.md` not needed; no motion rows)
