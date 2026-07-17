# 国内 Schema 与迁移工具基础交接

日期：2026-07-12
分支：`codex/domestic-db-migration-tooling`
基线：`720a1e7a`

## 结论

TencentDB Schema 迁移基础已在一次性 PostgreSQL 17 环境完成本地闭环：完整国内 Schema 可从空库创建，角色引导可重复执行，迁移账本不可更新/删除，历史 SQL checksum 变化会拒绝，应用组没有 DDL 或迁移账本权限。

本轮没有连接生产、TencentDB 或 Supabase 远端数据库，没有部署应用，没有迁移真实数据，没有修改生产 `DATA_BACKEND`，也没有接入真实资金。

## 已完成

- 从 23 个有序历史迁移确定性生成 `0001_domestic_schema.sql`。
- 生成结果固定为 26 张业务/Auth 表和 8 个必要项目函数。
- 删除 Supabase Auth、Storage、RLS policy 和浏览器角色依赖。
- 固定 `profiles.id -> auth_identities.id ON DELETE CASCADE`。
- 新增带目标确认、空库门禁、advisory lock 和 SHA-256 的迁移器。
- 迁移账本增加 UPDATE/DELETE 触发器和事务内历史快照复核。
- 新增 `mshcode_migrator` / `mshcode_app` 组角色和独立登录引导。
- 应用组只获业务 DML、序列权限和六个 Auth RPC；迁移账本完全隔离。
- 新增一键 Docker 演练和真实 PostgreSQL 集成测试。

## TDD 与演练证据

Schema 合约初始 RED：

```text
2 failed: bootstrap-roles.sql and 0002_application_permissions.sql missing
```

真实 PostgreSQL 初始 RED：

```text
4 failed: profiles missing, roles missing, migration ledger missing
```

演练过程中额外发现并修复：

- 迁移组缺少数据库级 `CREATE`。
- 迁移组不是 `public` Schema owner。
- 生成基线遗漏 `check_function_bodies=false`，导致函数先于表创建时失败。

最终演练：

```text
Test Files 1 passed
Tests 5 passed
domestic_schema_rehearsal_passed
first_run=0001,0002 second_run=none checksum_mutation=rejected
```

## 最终验证

- Schema 生成器连续运行前后 SHA-256 一致：`74dfa06cf5b5f8a4a8cfeeaa78ec952fe770d0b40ce2f5c0cf418852e758acf4`。
- `DATA_BACKEND=supabase corepack pnpm lint`：通过，0 warning。
- `DATA_BACKEND=supabase corepack pnpm typecheck`：通过。
- 全量 Vitest：69 个文件通过、11 个按环境跳过；325 项通过、48 项跳过。
- `DATA_BACKEND=supabase corepack pnpm build`：通过，生成 45 个页面；仅保留既有多 lockfile workspace-root 提示。
- 第二次 `db:domestic:rehearse-schema`：5/5 集成测试通过，checksum 篡改被拒绝。
- `git diff --check`：通过。

## 关键文件

- `database/domestic/bootstrap-roles.sql`
- `database/domestic/migrations/0001_domestic_schema.sql`
- `database/domestic/migrations/0002_application_permissions.sql`
- `scripts/domestic-db/generate-schema.mjs`
- `scripts/domestic-db/lib/migrations.mjs`
- `scripts/domestic-db/migrate.mjs`
- `scripts/run-domestic-schema-rehearsal.mjs`
- `tests/unit/database/domestic-schema.test.ts`
- `tests/unit/database/domestic-migration-runner.test.ts`
- `tests/integration/database/domestic-schema.test.ts`
- `docs/deployment/domestic-schema-migration-runbook.md`

## 尚未完成

- 生产只读数据导出和国内空库导入工具。
- 行数、主键集合、稳定字段摘要和外键孤儿自动校验。
- 脱敏生产快照恢复验收。
- 业务 PostgreSQL Repository、COS、SES 和两次全量预演。
- 6 至 12 小时生产离线切换。

下一步应继续“只读导出、空库导入、跨库校验”批次，不应直接连接生产或切换应用。
