# Log

## 2026-12-11

- build: change add-pti-email-updates (cập nhật hồ sơ từ email PTI, DB v6, chính sách quyền riêng tư mới); decision 0018; chưa deploy, chưa nộp xác minh scope gmail.readonly

## 2026-12-09

- archive: change claims-active-docs (39/39 task, code ở edf0b52) gộp vào openspec/specs (account +2 ~1, app-shell ~1, claim-tracking +4 ~1, claims +3 ~4, document-library +8 ~1 -3, document-ocr ~1, public-pages +1), chuyển sang openspec/changes/archive/2026-12-09-claims-active-docs; bỏ requirement Documents layout / Organise documents / Delete documents (kho chứng từ); sửa tên hàm đã xóa trong design; 0017 → stable (chủ dự án duyệt 2026-12-09, cùng bản quyền riêng tư task 10.1 và các câu chữ dev đề xuất); cập nhật roadmap, data/documents, domain/claim-documents, ui/icons (documents, merge không còn dùng)

- archive: change claim-status-reapply (20/20 task, code ở 860e886) gộp vào openspec/specs (claim-submission +2 ~1, claim-tracking +3 ~2), chuyển sang openspec/changes/archive/2026-12-09-claim-status-reapply; design Decision 5 ghi thêm trigger ở documents-repo (task 2.7), Decision 7 không hộp xác nhận "Sửa và nộp lại" (chủ dự án 2026-12-08); cập nhật domain/claim, data/claims (supplementText), roadmap (nợ còn mở: nhãn "hai tệp PDF" khi bổ sung chỉ văn bản, thông báo lỗi bất ngờ, khe test hoàn tác)

## 2026-12-08

- archive: change scan-first-claims (code ở 83e9ecf) đã gộp vào openspec/specs (account, claims, document-ocr, facilities: +3 requirement, ~4 sửa) và chuyển sang openspec/changes/archive/2026-12-08-scan-first-claims; giữ nguyên scenario claims.docs.breakdown-optional của 092497f; chưa commit

## 2026-11-29

- build: chuyển skill pwa-miniapp-sdd và các script build/deploy/autobuild vào orchestra chung; deploy build thẳng vào docs/ (.nojekyll rỗng, CNAME); xoá 0013, agents pwa-*, scripts riêng
- decisions: 0016 thay 0013: branch/worktree cục bộ, PR mô phỏng trên máy, remote chỉ có main; dùng đội agent orchestra chung (~/.claude/agents/orch-*, ~/.claude/skills/orchestra), profile riêng của pti ở .claude/orchestra.md

## 2026-11-28

- build: change scan-first-claims (kế hoạch Opus, thực thi Haiku 5.5): hồ sơ 3 bước Chụp → Đọc (OCR mọi trang, phân loại, trích xuất loại/ngày/cơ sở/chẩn đoán/số tiền) → Kiểm tra & gửi; bỏ CCCD, địa chỉ, dữ liệu thừa của người thân (DB v5); nút Quyền lợi dưới ảnh thẻ; cơ sở loại trừ thành liên kết nhỏ

## 2026-11-27

- build: sửa chip lọc hồ sơ, hiện ảnh hóa đơn ở bước Hóa đơn, sửa test e2e chập chờn; thêm e2e nén ảnh vượt 15 MB và Gmail khi offline (client giả)

- archive: cả 6 change đã archive vào openspec/specs; chưa commit, chưa deploy
- build: change add-claim-filing implemented (lập, gửi, theo dõi hồ sơ); chưa gửi Gmail thật

- build: change add-document-library implemented (OCR thật chạy trong trình duyệt offline; 730 unit, 64 e2e); sửa lỗi cache mô hình (MIME, Vary); chưa commit, chưa archive

- build: change add-facility-directory implemented (dữ liệu PTI thật: 232 bảo lãnh, 37 loại trừ; 517 unit, 52 e2e); chưa commit, chưa archive

- build: change add-benefit-plans implemented và kiểm tra đủ (348 unit, 34 e2e), sửa thứ tự cột màn hình rộng; chưa commit, chưa archive

## 2026-11-27

- build: ảnh thẻ lên đầu (chỉ mặt trước) + OCR tự điền; cài đặt nhận hồ sơ dùng chung (Marsh cố định, email mặc định điền sẵn); ngân hàng chỉ của nhân viên, chọn từ danh sách NAPAS của chia-tien; bản đồ Google Maps + xếp CSYT theo khoảng cách; decisions 0014, 0015 (chờ duyệt)

## 2026-11-26

- build: change add-public-pages implemented (trang /about/, /privacy/, email liên hệ do chủ dự án cung cấp); chưa archive, chưa deploy

- decisions: 0013 không ngoại lệ: deploy từ docs/ trên main, workflow dữ liệu commit thẳng vào main

- decisions: 0013 chỉ làm việc trên main, không branch hay worktree

- build: change add-account-and-people implemented (218 unit, 12 e2e pass); 13 icons added; commit trên main, chưa archive

- decisions: 0012 (bỏ hồ sơ tai nạn/tử vong, mẫu sửa 365 ngày, con đến 25, dữ liệu quyền lợi công khai)

- data: nhập bảng tóm tắt hợp đồng 2026–2027: public/data/benefits/2026.json, manifest, domain/policy-2026, decision 0011 (chờ duyệt); thêm memberType, loại claim optical, nộp bản gốc

- planning: tạo mẫu GYC trống public/forms/gyc-template.pdf + gyc-fields.json; không cần ký; một tệp PDF chứng từ gồm ảnh và hóa đơn điện tử; xác nhận hai địa chỉ nhận

- planning: nhận thông tin gửi claim (email, CC, tiêu đề, mẫu GYC, hạn 180 ngày); thêm domain/claim-form, data/documents; OCR tổng tiền và kho chứng từ chuyển vào giai đoạn 1 (change add-document-library); bỏ claimItems/claimDocs

- decisions: chủ dự án duyệt 0001–0010 (0004 deprecated, thay bởi 0010); chờ thông tin từ PTI/Marsh rồi mới chốt kế hoạch và bắt đầu xây dựng

- planning: decision 0010 gửi bằng Gmail API (thay 0004, mailto còn làm dự phòng); playbook google-oauth-verification; thêm change add-public-pages

- planning: thêm decision 0009 tên miền pti.fiddle.vn (chờ duyệt)

- planning: thêm product/overview, product/roadmap; domain (insured-person, account, backup, benefit-plan, medical-facility, claim, claim-documents, claim-channel); data (account, persons, files, claims, static-datasets); decisions 0002–0008; playbooks refresh-pti-data, update-benefits
- bootstrap: created knowledge bundle (product overview, decision 0001, app shell, iconography + icon catalog, deploy playbook)
