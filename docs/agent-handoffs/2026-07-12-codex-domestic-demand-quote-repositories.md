# 国内需求与报价 Repository 交接

日期：2026-07-12
分支：`codex/domestic-db-migration-tooling`

## 结论

需求与报价运行时入口已从直接 Supabase 数据访问迁移到领域 Repository。Supabase 过渡实现保留现网测试，原生 PostgreSQL 实现已用应用最小权限账号完成完整流程和并发选标演练。

本轮没有连接生产或远端数据库，没有部署、推送、切换生产后端、迁移对象或启用真实资金。

## 已完成

- `DemandRepository`：草稿/附件原子创建、所有者状态变化、公开/本人读取和参数化筛选。
- `QuoteRepository`：approved 门禁、需求锁、报价读取和完整选标事务。
- 九个需求/报价入口移除 Supabase 客户端与直接查询。
- Supabase 集成/E2E 显式使用过渡适配器。
- PostgreSQL 搜索 `%`、`_`、反斜杠安全转义。
- 并发选标只允许一个事务创建订单，另一个事务回滚。

## 演练证据

```text
Test Files 1 passed
Tests 1 passed
domestic_marketplace_rehearsal_passed
role=application demand_flow=verified quote_permissions=verified concurrent_selection=single_winner
```

演练最终状态：一个订单、一份 selected、一份 rejected、需求 matched；其他客户选标和未认证客户报价均被拒绝。

## 最终验证

- `DATA_BACKEND=supabase corepack pnpm lint`：通过，0 warning。
- `DATA_BACKEND=supabase corepack pnpm typecheck`：通过。
- 全量 Vitest：78 个文件通过、14 个按环境跳过；377 项通过、54 项跳过。
- `DATA_BACKEND=supabase corepack pnpm build`：通过，生成 45 个页面；仅保留既有多 lockfile workspace-root 提示。
- `db:domestic:rehearse-marketplace`：真实 PostgreSQL 并发流程通过。
- `git diff --check`：通过。

## 关键文件

- `lib/domain/demands/repository.ts`
- `lib/domain/demands/repositories/postgres.ts`
- `lib/domain/quotes/repository.ts`
- `lib/domain/quotes/repositories/postgres.ts`
- `tests/integration/marketplace/postgres-demand-quote.test.ts`
- `scripts/run-domestic-marketplace-rehearsal.mjs`

## 尚未完成

- 后台审核和治理 Repository。
- 订单履约、留言、交付、评价和争议 Repository。
- 商品、购买、通知、审计及历史支付 Repository。
- COS、SES、两次脱敏联合预演和生产维护窗口。

下一批优先迁移订单协作与争议领域，因为选标已在 PostgreSQL 创建订单，后续必须能够完全在同一后端完成履约闭环。
