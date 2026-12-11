---
type: Decision
title: Đọc thư PTI bằng gmail.readonly để cập nhật hồ sơ
description: Tùy chọn mặc định tắt; app xin gmail.readonly, chỉ đọc thư từ pticare@pti.com.vn, kiểm tra sau 18h ngày làm việc khi app mở. Bổ sung decision 0010.
status: stable
generated: { by: claude-sonnet-5-5, at: 2026-12-11T00:00:00Z }
verified:
  - { by: human:owner, at: 2026-12-11T00:00:00Z }
---

# Context

PTI báo tiến độ bồi thường bằng email từ `pticare@pti.com.vn`. Chủ dự án muốn app tự lấy thư và cập nhật hồ sơ mỗi ngày
lúc 18 giờ.

# Decision

- Thay phần "không xin `gmail.readonly`" của [0010](/decisions/0010-gmail-api-submission.md). Quyền đọc xin riêng, chỉ khi
  người dùng bật; gửi thư vẫn chỉ xin `gmail.send`.
- Thêm lệnh gọi mạng được phép: Gmail API `users.messages.list` / `get` từ trình duyệt, truy vấn luôn lọc
  `from:pticare@pti.com.vn`.
- Không có máy chủ ([0001](/decisions/0001-no-backend-local-first.md)): kiểm tra khi app đang mở hoặc ở lần mở đầu sau
  18 giờ ngày làm việc; không có token thì người dùng bấm một lần.
- Chỉ lưu các trường tóm tắt, không lưu nội dung thư hay số tài khoản; không vào tệp sao lưu.
- Thư bị Gmail đánh dấu `dmarc=fail` thì bỏ. Chưa bắt buộc `dmarc=pass` vì chưa kiểm tra được header của thư PTI thật.

# Consequences

- `gmail.readonly` là scope restricted: phải xác minh lại với Google trước khi người ngoài danh sách thử dùng được.
- PTI đổi mẫu thư thì app báo "thư chưa đọc được", không đổi trạng thái.
