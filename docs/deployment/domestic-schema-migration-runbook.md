# 国内 PostgreSQL Schema 迁移 Runbook

日期：2026-07-12

范围：在全新 TencentDB for PostgreSQL 数据库中创建国内业务/Auth Schema、迁移账本和应用权限。本文不执行生产数据导出、数据导入、COS 对象迁移、SES 配置、应用部署或 `DATA_BACKEND` 切换。

## 1. 固定边界

- 目标数据库必须是新建空库。
- `auth_identities.id = profiles.id`，历史用户 UUID 不重写。
- Schema 不包含 `auth.uid()`、`auth.users`、Supabase Storage、RLS policy、`anon`、`authenticated` 或 `service_role`。
- `mshcode_migrator` 是 NOLOGIN 迁移组，拥有 `public` Schema 和目标数据库 `CREATE` 权限。
- `mshcode_app` 是 NOLOGIN 应用组，只拥有业务表 DML、序列使用权和六个 Auth RPC 的执行权。
- 应用组不能访问 `domestic_schema_migrations`，不能创建 Schema，也不能执行触发器函数。
- 生产继续使用 `DATA_BACKEND=supabase` 和 `PAYMENT_PROVIDER=mock`，直到业务 Repository、COS、SES、两次全量预演和正式维护窗口全部通过。

## 2. 交付文件

- `database/domestic/bootstrap-roles.sql`
- `database/domestic/migrations/0001_domestic_schema.sql`
- `database/domestic/migrations/0002_application_permissions.sql`
- `scripts/domestic-db/migrate.mjs`
- `scripts/run-domestic-schema-rehearsal.mjs`

当前校验和：

```text
0001 74dfa06cf5b5f8a4a8cfeeaa78ec952fe770d0b40ce2f5c0cf418852e758acf4
0002 f72e049d68f9092f1339c8a5ce9cdac26f61846bbe7fa52377a9214c3f74e035
```

校验和随已评审 SQL 固定。已执行的迁移文件禁止原地修改，只能新增更高版本。

## 3. 本地演练

```bash
corepack pnpm run db:domestic:rehearse-schema
```

该命令只使用本机 Docker 和固定 digest 的 `postgres:17-alpine`，会自动：

1. 创建一次性回环数据库。
2. 连续执行两次角色引导，验证幂等性。
3. 首次应用 `0001`、`0002`。
4. 第二次执行迁移并要求零待执行项。
5. 验证 26 张表、外键、RLS、权限和迁移账本。
6. 篡改临时迁移副本并要求 checksum 拒绝。
7. 删除测试容器和临时文件。

成功输出必须包含：

```text
domestic_schema_rehearsal_passed
first_run=0001,0002 second_run=none checksum_mutation=rejected
```

## 4. TencentDB 前置准备

由腾讯云管理员完成：

1. 新建 PostgreSQL 空库并启用自动备份。
2. 限制数据库安全组，只允许应用 CVM 和维护机访问。
3. 准备管理员连接、迁移登录名/密码、应用登录名/密码。
4. 从批准的秘密管理渠道把密码注入维护会话，不写入仓库、聊天、命令历史或日志。
5. 明确 `DOMESTIC_EXPECTED_DATABASE`，不得使用模糊的默认数据库名。

角色引导使用四个 `psql` 变量：

```text
migrator_login
migrator_password
app_login
app_password
```

执行：

```bash
psql "$DOMESTIC_ADMIN_DATABASE_URL" \
  --set=migrator_login="$DOMESTIC_MIGRATOR_LOGIN" \
  --set=migrator_password="$DOMESTIC_MIGRATOR_PASSWORD" \
  --set=app_login="$DOMESTIC_APP_LOGIN" \
  --set=app_password="$DOMESTIC_APP_PASSWORD" \
  --file=database/domestic/bootstrap-roles.sql
```

执行后立即清除维护会话中的四个敏感环境变量。若同名登录已存在但不属于预期组、拥有高权限或同时属于两个组，脚本会中止。

## 5. Schema 状态和执行

先只读查看：

```bash
DOMESTIC_DATABASE_URL="$DOMESTIC_MIGRATOR_DATABASE_URL" \
DOMESTIC_EXPECTED_DATABASE="$DOMESTIC_EXPECTED_DATABASE" \
corepack pnpm run db:domestic:migrate -- status --confirm-domestic-target
```

确认目标主机、数据库名、迁移文件和 checksum 后执行：

```bash
DOMESTIC_DATABASE_URL="$DOMESTIC_MIGRATOR_DATABASE_URL" \
DOMESTIC_EXPECTED_DATABASE="$DOMESTIC_EXPECTED_DATABASE" \
corepack pnpm run db:domestic:migrate -- up --confirm-domestic-target
```

首次成功输出：

```text
domestic_migrations_applied:0001,0002
```

再次执行必须输出：

```text
domestic_migrations_applied:none
```

安全门：

- 缺少确认标志时，在建立连接前拒绝。
- URL 数据库名、期望数据库名、`current_database()` 任一不一致时拒绝。
- 首次迁移发现任何已有业务表时拒绝。
- 历史文件缺失、文件名变化或 checksum 变化时拒绝。
- 每个版本单独事务执行，失败后回滚并释放 advisory lock。
- 迁移账本禁止 UPDATE/DELETE，并在每个迁移事务内重新校验历史记录。

## 6. 回滚边界

本阶段不提供反向 DDL。因为目标必须是全新空库，Schema 初始化失败时：

1. 停止后续数据导入。
2. 保留错误日志和目标库快照用于排查。
3. 删除失败测试库，或从初始化前空库备份恢复。
4. 修复后在另一全新空库重新执行全部迁移。

禁止在包含业务数据的数据库中手工删除表、修改迁移账本或跳过 checksum。

## 7. 下一批任务

下一批独立交付包括：

1. Supabase 只读、可重复快照导出。
2. 国内空库原子导入。
3. 每表行数校验。
4. 主键集合摘要和稳定字段摘要校验。
5. 全部外键孤儿检查。
6. 脱敏生产快照在全新 TencentDB 测试库恢复。

完成上述任务前，不允许把生产 `DATA_BACKEND` 改为 `postgres`。
