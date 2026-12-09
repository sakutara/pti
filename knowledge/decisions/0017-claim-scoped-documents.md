---
type: Decision
title: Chứng từ thuộc hồ sơ, tự dọn chứng từ không dùng, lưu trữ và xóa hồ sơ đã hoàn thành
description: Mọi chứng từ nằm trong một hồ sơ; chứng từ không dùng được tự xóa theo quy tắc bảo thủ; xóa giải phóng bytes bằng bia mộ; hồ sơ paid/rejected lưu trữ hoặc xóa được.
status: stable
generated: { by: claude-opus-5-5, at: 2026-12-09T00:00:00Z }
verified:
  - { by: human:owner, at: 2026-12-09T00:00:00Z }
---

# Decision

Chủ dự án, 2026-12-09: "Quản lý chứng từ ở cấp độ hồ sơ… để tránh nhầm lẫn chứng từ giữa các hồ sơ", "Tự xóa luôn
chứng từ cũ không dùng đến", "Thêm tính năng lưu trữ cho hồ sơ đã hoàn thành, xóa hết file chứng từ, chỉ lưu lại thông
tin hồ sơ", "Thêm tính năng xóa hồ sơ cho hồ sơ đã hoàn thành". Change `claims-active-docs`:

- **Chứng từ thuộc hồ sơ**: chỉ được tạo trong một hồ sơ còn sửa được (draft, ready, need_info), `claimId` ghi cùng
  transaction với tệp. Không còn trang kho, bộ chọn chứng từ có sẵn, gộp hay thêm trang. Gỡ khỏi hồ sơ = xóa (có xác
  nhận). Xóa nháp xóa luôn chứng từ. Kiểm trùng ảnh chỉ trong một hồ sơ.
- **Xóa = bia mộ**: tệp bị xóa giữ bản ghi `deleted: 1` với blob rỗng, `bytes: 0`, `updatedAt` mới và op
  `file.delete`. Không xóa cứng, để khôi phục một bản sao lưu cũ hơn không làm sống lại dữ liệu đã xóa (gộp theo
  `updatedAt`, [backup](/domain/backup.md)) và để adapter đồng bộ sau này ([0008](/decisions/0008-gdrive-sync.md)) nhận được lệnh xóa.
- **Chứng từ không dùng đến** = sống và (không có hồ sơ và không đổi trong 24 giờ) hoặc (thuộc hồ sơ có trên máy đã
  bị xóa). Giữ khi hồ sơ không có trên máy, khi tệp là ảnh thẻ hoặc còn trong tệp đã dựng / đã gửi của hồ sơ sống. Chỉ
  xóa tệp do chứng từ sở hữu. Chạy lúc mở app và sau khôi phục sao lưu. Lần đầu trên một máy có chứng từ như vậy thì
  hỏi một lần (có "Sao lưu trước"); sau đó tự xóa, báo sau ở Trang chủ, ghi lần dọn ở Tài khoản. Không có đồng ý ngầm (kể cả máy mới cài). Làm rỗng bytes của tệp đã xóa trước đây chạy không cần đồng ý.
- **Hồ sơ đã hoàn thành** = `paid` hoặc `rejected`. **Lưu trữ**: xóa mọi chứng từ, tệp và tệp đã dựng; giữ mọi trường
  hồ sơ, dòng thời gian và bảng tóm tắt chứng từ (loại, ngày, số tiền); hồ sơ thành chỉ đọc (không nộp lại, không sửa
  kết quả). **Xóa**: xóa mềm hồ sơ, sự kiện, chứng từ, bia mộ tệp. Cả hai có xác nhận, không đảo ngược.
- Schema [documents](/data/documents.md) không đổi; [claims](/data/claims.md) thêm `archivedAt`, `archivedDocuments`
  (không index, không Dexie version mới). Định dạng sao lưu không đổi.

# Consequences

- Không còn chứng từ trôi nổi mới; chứng từ cũ không dùng tự biến mất — mất dữ liệu không đảo ngược, chỉ có hộp hỏi
  lần đầu và xác nhận trước lưu trữ/xóa.
- Lưu trữ và xóa giải phóng dung lượng thật; bản sao lưu nhỏ đi.
- Bản sao lưu cũ không khôi phục được thứ đã xóa (bia mộ mới hơn thắng).
- Hồ sơ từ chối đã lưu trữ/xóa không nộp lại được.
- Một ảnh dùng cho hai hồ sơ tốn hai bản.
