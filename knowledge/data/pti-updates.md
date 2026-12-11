---
type: Data Store
title: ptiUpdates table
description: Tóm tắt từng email PTI đã xử lý (Dexie v6); chỉ trên máy này, không vào tệp sao lưu hay outbox.
status: draft
generated: { by: claude-sonnet-5-5, at: 2026-12-11T00:00:00Z }
---

# ptiUpdates

`id (id thư Gmail), threadId, kind (received|settlement|unknown), claimNo, insuredName, noticeDate, claimed, paid,
receivedAt, claimId, outcome (applied|linked|review|unknown|dismissed), seen (0|1), updatedAt`

Indexes: `id, claimId`

# Liên quan

- `claims.ptiClaimNo` (không index, bản ghi cũ không có): số hồ sơ PTI, có đồng bộ và sao lưu cùng hồ sơ.
- `settings`: `ptiMail.enabled`, `ptiMail.lastCheckedAt` (chỉ trên máy này).
- Tắt tính năng xóa cả bảng và hai setting. Xem [decision 0018](/decisions/0018-pti-email-check.md).
