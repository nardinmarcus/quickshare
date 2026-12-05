# QuickShare

Express 4 + EJS，生产用 PostgreSQL（Vercel），本地没有 `DATABASE_URL` 时用内存仓储。路由鉴权链、CSRF、迁移与 DDL、视觉禁忌等约定由 `test/route-policy.test.js` 和 `test/repo-guardrails.test.js` 强制，`npm test` 的失败信息就是规则说明。

## 测试替你判断不了的事

- main 会被 Vercel 自动部署到生产：读取新列的代码，必须等对应迁移在生产库落地后再合并。
- 生产运行时只用 DML 权限的 `quickshare_app` 连库（`npm run db:provision-runtime-role`）；迁移要显式传 owner 的 `DATABASE_MIGRATION_URL` 再跑 `npm run db:migrate`。
- PostgreSQL 套件：`POSTGRES_TEST_URL='postgresql://postgres:password@127.0.0.1:5432/quickshare_test?sslmode=disable' npm run test:postgres`（会重建 `public` schema）。
- 改变用户可见行为（生成密码格式、文案、默认值）是产品决定，先问再改。
- 领域术语用 `CONTEXT.md`；界面视觉以 `DESIGN.md` 为准；Share API 合同在 `docs/api-capabilities.md` 和 `docs/spec-24-excerpts.md`。

## Agent skills

Issue 在 GitHub `nardinmarcus/quickshare`（`docs/agents/issue-tracker.md`），triage 标签见 `docs/agents/triage-labels.md`，领域文档布局见 `docs/agents/domain.md`。
