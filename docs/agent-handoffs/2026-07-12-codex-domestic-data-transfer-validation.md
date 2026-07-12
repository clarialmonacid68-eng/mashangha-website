# 国内数据库数据迁移与校验交接

日期：2026-07-12
分支：`codex/domestic-db-migration-tooling`
基线：`720a1e7a`

## 结论

国内数据库数据迁移工具已在一次性 PostgreSQL 17 双数据库环境完成本地闭环：源库只读可重复快照、敏感归档、国内空库单事务导入、24 表行数/主键/全字段摘要、动态外键孤儿检查和篡改拒绝均通过。

本轮没有连接 Supabase 生产库、TencentDB 或任何远端数据库，没有导出真实数据，没有部署、推送分支、切换 `DATA_BACKEND`、迁移对象二进制或启用真实资金。

## 已完成

- 固定 24 张持久表的外键安全顺序，排除 `auth_email_tokens` 和 `auth_sessions`。
- 归档采用逐行 canonical JSONL 数组，所有值保留 PostgreSQL 文本表示。
- 导出固定为 `REPEATABLE READ READ ONLY`，以临时目录完成后原子改名。
- 归档目录 `0700`、文件 `0600`，每表记录文件、主键和全字段 SHA-256。
- 导入前验证全部归档 checksum，并要求目标 `0001`、`0002` checksum 正确及 26 张表全空。
- 导入固定为一个事务、参数化批次、identity sequence 重置和失败整体回滚。
- 校验固定为只读可重复读事务，逐表重扫三个指标。
- 动态读取 `pg_constraint`、`pg_attribute`，检查 `public` 中全部外键孤儿。
- 新增合成样本，覆盖完整业务链路且不含真实邮箱、密码、令牌、会话或对象二进制。
- 新增一次性双库 Docker 演练和真实 PostgreSQL 集成测试。
- 新增 6 至 12 小时维护窗口 Runbook、停止条件、回退边界和 30 天归档销毁要求。

## 演练证据

单元测试：

```text
Test Files 1 passed
Tests 22 passed
```

第一次真实演练正确暴露 `pg` 对 PostgreSQL `name[]` 返回字符串的问题。查询将 `pg_attribute.attname` 转为 `text[]` 后，第二次完整通过：

```text
Test Files 1 passed
Tests 2 passed
domestic_data_rehearsal_passed
source=read_only target=atomic counts=matched digests=matched foreign_keys=clean mutation=rejected
```

演练还证明：

- `9007199254740993` bigint 未经过 JavaScript number 精度损失。
- JSONB 稳定值一致。
- 故意修改 `audit_logs.action` 后，全字段摘要校验拒绝。
- 恢复原值后再次校验通过。
- 容器和归档在成功/失败路径均自动清理。

## 最终验证

- `DATA_BACKEND=supabase corepack pnpm lint`：通过，0 warning。
- `DATA_BACKEND=supabase corepack pnpm typecheck`：通过。
- 全量 Vitest：70 个文件通过、12 个按环境跳过；347 项通过、50 项跳过。
- `DATA_BACKEND=supabase corepack pnpm build`：通过，生成 45 个页面；仅保留既有多 lockfile workspace-root 提示。
- `db:domestic:rehearse-schema`：5/5 集成测试通过，迁移 checksum 篡改被拒绝。
- `db:domestic:rehearse-data`：2/2 集成测试通过，数据篡改被摘要校验拒绝。
- `git diff --check`：通过。

## 关键文件

- `scripts/domestic-db/lib/data-catalog.mjs`
- `scripts/domestic-db/lib/data-archive.mjs`
- `scripts/domestic-db/export-data.mjs`
- `scripts/domestic-db/import-data.mjs`
- `scripts/domestic-db/verify-data.mjs`
- `scripts/domestic-db/domestic-data-fixture.sql`
- `scripts/run-domestic-data-rehearsal.mjs`
- `tests/unit/database/domestic-data-archive.test.ts`
- `tests/integration/database/domestic-data-transfer.test.ts`
- `docs/deployment/domestic-data-transfer-runbook.md`

## 尚未完成

- 未执行生产只读导出、TencentDB 生产导入或正式维护窗口。
- 未用脱敏生产快照在 TencentDB 测试库完成两次全量恢复计时。
- 未完成业务 PostgreSQL Repository 的全部切换和回归。
- 未完成 COS 对象二进制迁移、对象摘要和应用引用校验。
- 未完成国内 SES、应用部署、域名/备案和可观测性门禁。
- 未批准生产 `DATA_BACKEND=postgres` 或真实支付。

## 下一步

下一批应优先完成 PostgreSQL Repository 适配和应用级集成测试，使应用能够在本地国内 Schema 上跑通核心业务。随后并行推进 COS 对象迁移工具与国内邮件服务，最后在脱敏全量快照上完成两次 6 至 12 小时内的联合预演。未完成这些门禁前，不进入生产切换。
