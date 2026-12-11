## 1. Quyết định và dữ liệu
- [x] 1.1 Decision 0018 (đọc thư PTI bằng `gmail.readonly`); cập nhật 0010, `.claude/orchestra.md` (lệnh gọi mạng cho phép)
- [x] 1.2 Dexie v6 `ptiUpdates`, `Claim.ptiClaimNo`; `knowledge/data/`

## 2. Logic thuần (TDD, fixture giả)
- [x] 2.1 `src/domain/pti-mail.ts`: phân tích hai loại thư, thiếu trường → `unknown`
- [x] 2.2 `src/domain/pti-match.ts`: khớp hồ sơ và quyết định hành động
- [x] 2.3 `src/domain/check-schedule.ts`: `dueSlot`, `isDue`

## 3. Gmail và đồng bộ
- [x] 3.1 `gis.ts` + `gmail-session.ts`: scope đọc riêng, biết token hiện có quyền gì
- [x] 3.2 `src/lib/gmail-read.ts`: list (luôn lọc người gửi), get, kiểm tra From
- [x] 3.3 `src/data/pti-check.ts`: chạy kiểm tra, áp dụng qua `setStatus`, chống trùng, tắt thì xóa

## 4. Giao diện
- [x] 4.1 Công tắc + lời giải thích + "Kiểm tra ngay" trong Tài khoản
- [x] 4.2 Thẻ đến hạn / thông báo trên Trang chủ, badge, danh sách "Cần bạn xem"
- [x] 4.3 Số hồ sơ PTI và "Mở thư trong Gmail" ở chi tiết hồ sơ
- [x] 4.4 E2E với Gmail giả (`dist-gmail-e2e`)

## 5. Chính sách
- [x] 5.1 `public/privacy/`, `public/about/`, `vi.ts` theo bản nháp trong design; ngày hiệu lực mới
- [x] 5.2 Playbook xác minh OAuth: thêm scope restricted, kịch bản video, đối chiếu yêu cầu CASA

## 6. Phát hành
- [ ] 6.1 Chạy thử với tài khoản người dùng thử, xác nhận `dmarc=pass` trên thư PTI thật
- [ ] 6.2 Chính sách mới phải lên trang trước khi nộp xác minh
