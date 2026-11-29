---
type: Decision
title: Branch và worktree cục bộ, PR mô phỏng trên máy, remote chỉ có main
description: Đội agent (orchestra) làm mỗi task trên một branch/worktree cục bộ, TL duyệt và merge vào main trên máy; chỉ main được push.
status: stable
generated: { by: claude-opus-5-5, at: 2026-11-29T00:00:00Z }
verified:
  - { by: human:owner, at: 2026-11-29T00:00:00Z }
---

# Decision

Chủ dự án, 2026-11-29 (thay quy tắc cũ "chỉ làm trên main, không branch/worktree", đã xoá):

- Dùng lại branch và git worktree, **chỉ trên máy**: mỗi task một branch `task/<id>` và một worktree `.claude/worktrees/<id>`.
- Không mở PR trên GitHub. "PR" là PR cục bộ (`~/.claude/skills/orchestra/scripts/lpr.sh`, hồ sơ trong `.orchestra/prs/`):
  dev mở → QA kiểm tra lại toàn bộ → TL review → TL merge `--no-ff` vào `main` cục bộ (chạy autobuild).
- Gộp code và xử lý conflict là việc của TL; DevOps chỉ deploy.
- Remote chỉ có một branch: `main`. `.githooks/pre-push` (do `install.sh` của orchestra cài) từ chối mọi ref khác. Push chỉ khi chủ dự án xác nhận deploy.
- Build trên máy. Deploy build thẳng vào `docs/` trên `main`, luôn có `.nojekyll` rỗng và `CNAME` (`pti.fiddle.vn`); GitHub Pages phát hành từ `main` `/docs` ([playbook](/playbooks/deploy.md)). Không có `gh-pages`, không CI trên GitHub.
- Workflow làm mới dữ liệu PTI trên GitHub vẫn commit thẳng vào `main` như trước.
- Số dev chạy song song tối đa 4, chỉ mở khi cần và khi máy còn RAM (`~/.claude/skills/orchestra/scripts/capacity.sh`, ngân sách RAM dùng chung cho mọi project trên máy); e2e chạy một lượt một lúc vì Playwright dùng cổng cố định.
- Đội agent, quy trình (PWA, OpenSpec, OKF, SDD/TDD, ui-ux-pro-max) và các script build/deploy/autobuild là bộ chung trong `~/.claude` (agents `orch-*`, skill `orchestra`); pti không còn bản riêng (đã xoá skill `pwa-miniapp-sdd`, agents `pwa-*`, `scripts/autobuild.sh`, `postbuild.mjs`, `publish-docs.mjs`). Phần riêng của pti nằm ở `.claude/orchestra.md`.

# Consequences

- Mọi thay đổi code có bước duyệt (QA + TL) trước khi vào `main`.
- Cần `git pull` trước khi bắt đầu một giai đoạn, vì workflow dữ liệu có thể đã commit lên `main` trên remote.
- Worktree dùng chung `node_modules` của bản chính qua symlink; task đổi dependency phải `npm ci` trong worktree.
- Build, deploy và autobuild cần orchestra có trong `~/.claude` của máy build; máy khác không có thì hook bỏ qua autobuild.
