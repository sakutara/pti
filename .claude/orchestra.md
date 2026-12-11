# Orchestra project profile — pti

Generic agents: `~/.claude/agents/orch-*.md`; playbook and default stack:
`~/.claude/skills/orchestra/` (`references/pwa-stack.md`). pti follows the default stack (PWA,
OpenSpec, OKF, SDD/TDD, ui-ux-pro-max, local merge + build, Pages from `main` `/docs`).
This file lists only what is specific to pti.

## Project
- name: PTI Claim — https://pti.fiddle.vn/
- what it is / who uses it: PWA giúp nhân viên được bảo hiểm PTI (qua Marsh) lập, nộp, theo dõi hồ sơ bồi thường — `knowledge/product/overview.md`
- status: running (phase 1 MVP shipped; phase 2 in `knowledge/product/roadmap.md`)
- language: all artifacts and UI in Vietnamese (`src/i18n/vi.ts`); OpenSpec headings, SHALL/MUST, scenario ids and code in English

## Stack and hard constraints (beyond the default stack)
- Local account only, no OAuth for identity ([0002](knowledge/decisions/0002-local-account.md)).
- Allowed network calls: Gmail API `gmail.send` from the browser ([0010](knowledge/decisions/0010-gmail-api-submission.md)), opt-in Gmail read of PTI mail only ([0018](knowledge/decisions/0018-pti-email-check.md)), Google Drive `appDataFolder` sync ([0008](knowledge/decisions/0008-gdrive-sync.md)), same-origin `public/data/**` and `public/ocr/**`. Nothing else.
- Google OAuth tokens only in memory; never persisted or backed up.
- OCR runs in the browser (VietOCR/onnxruntime-web, model in `public/ocr/`, cached on demand, never precached) ([0005](knowledge/decisions/0005-vietocr-copied.md)).
- Public repo: only public PTI information ([0007](knowledge/decisions/0007-public-repo-content.md)).
- `/about/` and `/privacy/` are static pages in `public/`; keep them accurate when data handling or Google scopes change.

## Commands (run from the repo root or a worktree)
| purpose | command |
|---|---|
| install deps | `npm ci` |
| typecheck | `npx tsc -b` |
| unit tests (all) | `npx vitest run` |
| unit tests, capped workers | `npx vitest run --maxWorkers=2` |
| single test file | `npx vitest run <file>` |
| lint | — (none) |
| e2e | `npx playwright test <spec files> --trace off` (all: `npm run test:e2e -- --trace off`) |
| e2e ports | 4173 4174 |
| build | `npm run build` |
| main check (after each merge) | `.autobuild/status.json` must be `passed` for HEAD (post-merge hook; else `npm run autobuild`) |
| deploy | `npm run deploy` (orchestra `pages-build.sh`: straight into `docs/` + `.nojekyll`, `CNAME`, `404.html`) |

## Artifacts — default orchestra layout
BR `openspec/changes/<id>/proposal.md` · roadmap `knowledge/product/roadmap.md` · EA
`openspec/changes/<id>/design.md` · decisions `knowledge/decisions/NNNN-*.md` · specs
`openspec/changes/<id>/specs/<capability>/spec.md` · tasks `openspec/changes/<id>/tasks.md` ·
archive `npx openspec archive <id> --yes`. Validate: `npx openspec validate <id> --strict`, `npm run check:okf`.

## Ownership
- SA-only paths: `openspec/**`, `knowledge/**`, `src/icons/**`
- never edit (anyone): `docs/` (only DevOps via `npm run deploy`), `public/data/*.json` facilities (refreshed by the GitHub data workflow; benefits per `knowledge/playbooks/update-benefits.md`)
- never commit: `/*.pdf` contract documents, `.claude/settings.local.json`

## Test conventions (beyond the default)
- E2E needed when a task touches `src/pages/`, `src/ui/`, routing, the service worker, OCR, or lists a `tests/e2e/` file.
- Gmail e2e uses a fake OAuth client and its own build (`dist-gmail-e2e`, port 4174).

## Deploy
- site: https://pti.fiddle.vn/ (CNAME `pti.fiddle.vn`, `public/CNAME` + `git config orchestra.cname`)
- playbook: `knowledge/playbooks/deploy.md`
- preconditions: `git pull` first — the GitHub data workflow commits facility data to `main` on the remote.
