# 国内开发者 Repository 交接

日期：2026-07-12
分支：`codex/domestic-db-migration-tooling`

## 结论

开发者资料和认证申请已从页面/API 直接 Supabase 调用迁移到领域 Repository。Supabase 适配器保留当前生产行为，原生 PostgreSQL 适配器已在一次性 PostgreSQL 17 中以应用最小权限账号完成真实验证。

本轮没有连接生产、TencentDB 或 Supabase 远端环境，没有部署、推送、切换生产 `DATA_BACKEND`、迁移对象或启用真实支付。

## 已完成

- 新增 `DeveloperRepository` 合约和失败关闭的后端工厂。
- 新增 `SupabaseDeveloperRepository`，封装现有表查询和 Actor RPC。
- 新增 `PostgresDeveloperRepository`，使用参数化 SQL、Actor 行锁和事务。
- 申请开发者角色支持幂等 profile/role 写入。
- 提交或重新提交资料固定状态为 `pending`，清空拒绝原因和历史价格字段。
- 公开列表/详情只返回 approved，并以明确列清单隔离私有资料。
- 五个开发者入口已移除 `createClient()` / `createServiceClient()`。
- 新增 Repository 工厂、入口边界、SQL/事务和真实 PostgreSQL 测试。
- 新增固定 PostgreSQL 17 镜像的一键演练。

## 演练证据

```text
Test Files 1 passed
Tests 3 passed
domestic_developer_rehearsal_passed
role=application actor_lock=verified idempotency=verified public_boundary=verified suspended_actor=rejected
```

演练使用 `mshcode_app` 应用登录而非管理员账号，并证明：

- 重复申请不会产生重复 developer 角色。
- 重新提交会清空 rejection 和历史价格字段。
- pending/rejected 不进入公开列表或公开详情。
- 公开详情不包含联系方式和收款主体。
- 封禁 Actor 的两条写路径均回滚且不产生开发者状态。

## 最终验证

- `DATA_BACKEND=supabase corepack pnpm lint`：通过，0 warning。
- `DATA_BACKEND=supabase corepack pnpm typecheck`：通过。
- 全量 Vitest：73 个文件通过、13 个按环境跳过；357 项通过、53 项跳过。
- `DATA_BACKEND=supabase corepack pnpm build`：通过，生成 45 个页面；仅保留既有多 lockfile workspace-root 提示。
- `db:domestic:rehearse-developers`：3/3 真实 PostgreSQL 集成测试通过。
- `git diff --check`：通过。

## 关键文件

- `lib/domain/developers/repository.ts`
- `lib/domain/developers/repositories/supabase.ts`
- `lib/domain/developers/repositories/postgres.ts`
- `lib/domain/developers/errors.ts`
- `lib/domain/developers/service.ts`
- `tests/integration/developers/postgres-repository.test.ts`
- `scripts/run-domestic-developer-rehearsal.mjs`
- `docs/deployment/domestic-developer-repository-runbook.md`

## 尚未完成

- 账户设置和后台开发者审核仍使用 Supabase。
- 需求、报价、订单、商品、通知、审计和历史支付领域尚未迁移。
- COS、SES、两次脱敏全量联合预演和生产维护窗口尚未完成。
- 生产 PostgreSQL 业务模式仍被代码门禁拒绝。

## 下一步

下一批应迁移需求与报价 Repository。两者共享需求开放状态、开发者 approved 状态和“不能给自己的需求报价”等事务规则，应在同一个真实 PostgreSQL 演练中验证，但继续保持独立领域接口。
