# Design

## Mẫu thư thật (khảo sát 2026-12-11, 4 thư)

Người gửi `pticare@pti.com.vn`. Tiêu đề:
`<mã đơn vị> - <loại> - <HỌ TÊN> - <mã NV> - <mã số> - <số hồ sơ>`

| Loại (trong tiêu đề) | Trường đọc được trong thân thư |
|---|---|
| `Thông báo nhận HSBT/ NOTIFICATION OF RECEIVING CLAIM DOCUMENT` | ngày PTI nhận, số hồ sơ, người được bảo hiểm - mã NV, ngày xảy ra sự kiện |
| `Thông báo trả tiền bảo hiểm/ NOTICE OF CLAIM SETTLEMENT` | ngày thông báo, số hồ sơ, người được bảo hiểm - mã NV, số tiền yêu cầu, số tiền được chi trả |

Số hồ sơ có dạng `0000000/CN.4.5/BT-092/000/2026`. Số tiền dạng `1,234,000 VND`. Thư trả tiền nói PTI tự chuyển khoản
trong 3 ngày và cho 10 ngày làm việc để xin lại chứng từ gốc.

Repo công khai (decision 0007): fixture test **phải là dữ liệu giả** dựng theo cấu trúc trên. Không chép thư thật, tên,
mã NV, số tài khoản, số hồ sơ hay liên kết.

## Decisions

### 1. Lịch kiểm tra
`dueSlot(now)` = mốc 18:00 thứ Hai–Sáu gần nhất đã qua, theo giờ máy. Đến hạn khi `lastCheckedAt < dueSlot(now)`.
Xét lúc mở app, lúc app trở lại foreground, và bằng hẹn giờ nếu app đang mở. Đến hạn mà token còn hạn và có quyền đọc:
tự chạy. Ngược lại: hiện thẻ "Kiểm tra email PTI", một chạm mở cửa sổ Google (trình duyệt chỉ cho mở trong thao tác
chạm). Có thêm nút "Kiểm tra ngay" trong Tài khoản. Ngày lễ không loại trừ (giống `working-days.ts`).

### 2. Quyền và phạm vi đọc
Scope: `openid email https://www.googleapis.com/auth/gmail.readonly`, xin riêng khi bật. Gửi thư vẫn chỉ xin
`gmail.send`. Google không có quyền "chỉ đọc thư của một người gửi" nên giới hạn do app thực thi:
- `users.messages.list` luôn có `q=from:pticare@pti.com.vn after:<epoch giây>`; không có lệnh list nào khác.
- Chỉ `messages.get` các id do truy vấn đó trả về; kiểm tra lại header `From` đúng địa chỉ trước khi đọc thân thư.
- Bỏ thư mà `Authentication-Results` của Gmail báo `dmarc=fail`. Chưa bắt buộc `dmarc=pass` (xem Open Questions).
- Lần đầu nhìn lại 90 ngày; sau đó từ `lastCheckedAt` trừ 2 ngày, chống trùng bằng id thư đã xử lý.

### 3. Lưu gì
Chỉ lưu: id thư, thread id, loại, số hồ sơ, ngày, số tiền, tên người được bảo hiểm, claim đã khớp, đã xem hay chưa.
**Không lưu** thân thư, số tài khoản, liên kết, địa chỉ người nhận. Token vẫn chỉ ở bộ nhớ.
Bảng mới `ptiUpdates` (Dexie v6, khóa là id thư); `Claim.ptiClaimNo: string | null` (không index).
Cài đặt bật/tắt và `lastCheckedAt` nằm trong `settings`, theo từng máy, không vào tệp sao lưu.

### 4. Khớp thư với hồ sơ
Xử lý thư cũ trước. Chỉ xét hồ sơ chưa xóa, chưa lưu trữ, đã nộp.
1. Trùng `ptiClaimNo`.
2. Thư nhận HSBT: người được bảo hiểm (mã NV + tên bỏ dấu, không phân biệt hoa thường) và ngày sự kiện =
   `treatmentDate`.
3. Thư trả tiền chưa khớp theo (1): người được bảo hiểm và số tiền yêu cầu = `totalClaimed`.

Đúng **một** ứng viên mới tự cập nhật. 0 hoặc nhiều hơn: mục "Cần bạn xem" với danh sách hồ sơ để chọn tay hoặc bỏ qua.

### 5. Đổi trạng thái
| Thư | Điều kiện | Hành động |
|---|---|---|
| Nhận HSBT | `submitted` | giữ trạng thái, lưu `ptiClaimNo`, thêm sự kiện "PTI đã nhận hồ sơ" |
| Trả tiền | chi trả = yêu cầu = `totalClaimed` | `approved` |
| Trả tiền | chi trả < `totalClaimed` | `partially_approved`, lý do "Theo thông báo PTI, xem chi tiết trong email" |
| Trả tiền | chi trả > `totalClaimed` | không đổi, "Cần bạn xem" |
| Trả tiền | hồ sơ `need_info` | ghi `submitted` rồi kết quả |
| Bất kỳ | hồ sơ đã có kết quả | không đổi, chỉ ghi nhận thư |
| Không nhận ra | | không đổi, báo "PTI gửi thư mới" kèm "Mở thư trong Gmail" |

Mọi thay đổi đi qua `setStatus` (giữ outbox, sự kiện) nên "Sửa kết quả" hoàn tác được.

### 6. Tắt tính năng
Xóa `ptiUpdates`, `lastCheckedAt`, quên token. Giữ trạng thái và dòng thời gian đã ghi. Có liên kết tới
myaccount.google.com/permissions để thu hồi hẳn quyền (thu hồi token sẽ mất cả quyền gửi).

### 7. Nội dung chính sách (bản nháp, phát hành cùng tính năng)

Lời giải thích trước khi bật:
> Khi bật, ứng dụng xin quyền **đọc Gmail** của bạn. Google cấp quyền đọc cho cả hộp thư, nhưng ứng dụng chỉ tìm và đọc
> thư từ pticare@pti.com.vn để cập nhật hồ sơ bồi thường. Thư được xử lý ngay trên máy bạn, không gửi đi đâu. Bạn có
> thể tắt bất cứ lúc nào.

`/privacy/`, mục "Dữ liệu người dùng của Google", thay câu "Ứng dụng không bao giờ đọc nội dung hộp thư":
> **Cập nhật hồ sơ từ email PTI (tùy chọn, mặc định tắt).** Nếu bạn bật, ứng dụng xin quyền gmail.readonly. Quyền này
> về kỹ thuật cho phép đọc toàn bộ hộp thư, nhưng ứng dụng chỉ tìm và đọc thư gửi từ pticare@pti.com.vn, khoảng một lần
> mỗi ngày làm việc sau 18 giờ, khi ứng dụng đang mở. Từ các thư đó, ứng dụng chỉ lưu trên máy bạn: mã thư, loại thông
> báo, số hồ sơ bồi thường, ngày, tên người được bảo hiểm và số tiền. Ứng dụng không lưu nội dung thư hay số tài khoản,
> không đọc tệp đính kèm, không gửi dữ liệu thư tới máy chủ nào và không có ai ngoài bạn xem được. Tắt tính năng sẽ xóa
> dữ liệu đã lấy từ email; trạng thái hồ sơ đã cập nhật được giữ lại.
>
> Nếu không bật tính năng này, ứng dụng không đọc hộp thư của bạn.

English:
> **Claim updates from PTI email (optional, off by default).** If you turn it on, the app requests gmail.readonly.
> Technically this permission covers the whole mailbox, but the app only searches for and reads messages from
> pticare@pti.com.vn, about once per working day after 6 pm while the app is open. It stores on your device only the
> message ID, notice type, claim number, dates, insured person's name and amounts. It does not store message bodies or
> bank account numbers, does not read attachments, sends no email data to any server, and no human other than you can
> access it. Turning it off deletes the data taken from email; claim statuses already updated are kept. If you do not
> turn it on, the app does not read your mailbox.

`/about/` và `gmail.connect.explain`: bỏ "không thể đọc hộp thư"; nói quyền gửi không đọc thư, việc đọc thư PTI là tùy
chọn riêng. Cập nhật ngày hiệu lực.

## Risks

- **Xác minh Google**: scope restricted xét kỹ hơn; app chạy hoàn toàn trên máy người dùng có thể được miễn đánh giá bảo
  mật CASA nhưng phải đối chiếu tài liệu Google hiện hành trước khi nộp. Nếu đang chờ duyệt `gmail.send`, thêm scope
  mới làm phải duyệt lại.
- **PTI đổi mẫu thư**: phân tích thiếu trường nào thì coi là "không nhận ra", không đoán.
- **Không đúng 18:00**: đã được chủ dự án chấp nhận.

## Open Questions

1. Mẫu thư "yêu cầu bổ sung" và "từ chối" của PTI? Có thì thêm bộ nhận diện.
2. Thư PTI (gửi qua dịch vụ trung gian) có đạt `dmarc=pass` không? Kiểm tra bằng "Hiện bản gốc" trong Gmail trước khi
   bật điều kiện này.
3. Thư cho người thân: trường "Tên nhân viên" và mã NV ghi thế nào? Cả 4 mẫu đều là chính nhân viên.
