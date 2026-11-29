---
type: Playbook
title: Deploy to GitHub Pages
description: Build locally straight into docs/ on main (empty .nojekyll, CNAME), commit and push main; Pages serves main /docs.
status: stable
generated: { by: claude-opus-5-5, at: 2026-11-29T00:00:00Z }
---

Một lần khi tạo repo trên GitHub: Settings → Pages → Deploy from a branch → `main`, thư mục `/docs`
([0016](/decisions/0016-local-branches-orchestra.md)). Tên miền: `public/CNAME` = `pti.fiddle.vn` ([0009](/decisions/0009-custom-domain.md)).

# Steps (DevOps của orchestra làm, sau khi chủ dự án xác nhận)

1. On `main`: `git pull`; không còn local PR đang mở; `.autobuild/status.json` là `passed` cho HEAD (`npm run autobuild` nếu chưa).
2. `npm run test:e2e`; `npm run preview` → load, go offline, reload: shell must render.
3. `npm run deploy` — build thẳng vào `docs/`, luôn ghi `docs/.nojekyll` (rỗng), `docs/CNAME`, `docs/404.html`. Lệnh này không commit, không push.
4. Commit `docs/` và push `main` (chỉ `main` được lên remote).
5. Open `https://pti.fiddle.vn/` and confirm the service worker is active.
