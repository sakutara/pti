# Tự kiểm tra email PTI để cập nhật tình trạng hồ sơ

## Why

Chủ dự án (2026-12-11): PTI báo tiến độ bồi thường qua email từ `pticare@pti.com.vn`, nhưng người dùng phải tự đọc rồi
tự ghi kết quả vào app. App nên tự lấy các thư đó mỗi ngày làm việc lúc 18:00, cập nhật hồ sơ và báo cho người dùng.

## What Changes

- Tùy chọn **"Cập nhật hồ sơ từ email PTI"** trong Tài khoản, mặc định **tắt**.
- Khi bật: xin thêm quyền `gmail.readonly` (chỉ lúc bật, tách khỏi quyền gửi).
- Kiểm tra mỗi ngày làm việc sau 18:00. Không có máy chủ nên app kiểm tra **khi đang mở** hoặc ở lần mở đầu tiên sau
  mốc đó (chủ dự án chọn 2026-12-11); token hết hạn thì cần một chạm.
- Chỉ truy vấn thư từ `pticare@pti.com.vn`.
- Thư "Thông báo nhận HSBT": gắn số hồ sơ PTI vào hồ sơ, ghi vào dòng thời gian.
- Thư "Thông báo trả tiền bảo hiểm": chuyển hồ sơ sang `approved` hoặc `partially_approved` kèm số tiền.
- Thư khác từ PTI, hoặc không khớp chắc chắn: báo cho người dùng, không đổi trạng thái.
- Thông báo trong app (thẻ trên Trang chủ, dấu trên hồ sơ, badge biểu tượng app).
- Sửa chính sách quyền riêng tư, trang giới thiệu và lời giải thích trong app vì app **có đọc email**.

## Out of scope

- Thông báo đẩy khi app đóng (cần máy chủ).
- Tự đánh dấu `paid`: PTI chỉ báo sẽ chuyển khoản, người dùng xác nhận khi tiền về.
- Tự nhận diện thư yêu cầu bổ sung / từ chối: chưa có mẫu thật (xem Open Questions trong design).
- Đọc tệp đính kèm, mở liên kết trong thư.

## Impact

- Capability mới `pti-email-updates`; sửa `gmail-connection`, `public-pages`.
- Cần decision mới 0018, thay phần "không xin `gmail.readonly`" của decision 0010 và danh sách lệnh gọi mạng cho phép.
- `gmail.readonly` là scope **restricted**: phải xác minh lại với Google, có thể kèm đánh giá bảo mật. Trước khi được
  duyệt, chỉ người dùng thử (tối đa 100) bật được.
