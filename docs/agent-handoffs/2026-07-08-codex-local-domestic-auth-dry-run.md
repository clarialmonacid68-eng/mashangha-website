# Codex 本地国内 Auth dry-run 记录

日期：2026-07-08
执行人：Codex / 总设计师线程
范围：本地 Docker 空库结构演练，不连接生产库，不包含真实业务数据。

## 结论

- 本地空库结构演练已通过。
- `docs/deployment/generated/domestic-auth-cutover-dry-run.sql` 在最小 Supabase-like fixture 上可执行。
- dry-run 末尾 `rollback;` 生效，演练后新增 Auth 表未持久化。
- `profiles_id_fkey` 演练后仍指向 `auth.users`。
- 这不等于真实克隆库演练通过；生产前仍必须使用包含现有业务数据的非生产克隆库再跑一次。

## 本轮新增/修正

- 新增本地 Postgres 容器配置：`docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml`
- 新增最小测试结构：`docs/deployment/generated/domestic-auth-local-fixture.sql`
- 增强 dry-run 脚本：`scripts/run-domestic-auth-dry-run.mjs`
  - 支持宿主机 `psql`
  - 支持通过 `DRY_RUN_PSQL_DOCKER_CONTAINER` 调用 Docker 容器内 `psql`
  - 继续要求 `CLONE_DATABASE_URL`
  - 继续要求 `--confirm-non-production`
  - 继续拒绝看起来像 `prod/production` 的连接串

## 执行过程

启动本地临时库：

```bash
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml up -d
```

首次 dry-run 失败：

```text
ERROR: column au.email_confirmed_at does not exist
```

判断：

- Agent2 dry-run SQL 读取 `auth.users.email_confirmed_at`。
- 真实 Supabase Auth 表通常有该列。
- 问题在本地 fixture 不完整，不是 cutover SQL 主逻辑错误。

修正：

- 在 `domestic-auth-local-fixture.sql` 的 `auth.users` 加入 `email_confirmed_at timestamptz`。
- fixture 用户写入 `email_confirmed_at = now()`，覆盖 active 用户迁移路径。

重建本地临时库：

```bash
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml down -v
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml up -d
```

执行 dry-run：

```bash
CLONE_DATABASE_URL="postgres://postgres:local_dry_run_password@127.0.0.1:55432/mshcode_auth_dry_run" \
DRY_RUN_PSQL_DOCKER_CONTAINER="mshcode-domestic-auth-dry-run-db" \
  node scripts/run-domestic-auth-dry-run.mjs --confirm-non-production
```

关键输出：

```text
NOTICE: domestic auth cutover dry-run checks passed; transaction will roll back
ROLLBACK
auth_identities_after_dry_run: null
auth_email_tokens_after_dry_run: null
auth_sessions_after_dry_run: null
profiles_fk_target: auth.users
```

## 下一步

1. 准备非生产克隆库或本地还原库，必须包含真实现有业务数据。
2. 在克隆库再执行同一个受控脚本。
3. 克隆库通过后，让 Agent1 继续改 Auth repository：
   - 注册调用数据库事务函数创建 identity/profile/customer role。
   - token 创建前撤销旧 token 或事务内替换旧 token。
   - token 消费调用原子函数。
   - 重置密码后撤销旧 session。
4. 同步推进 Agent3 的腾讯云 SES 真实投递 smoke。

## 注意

- 本轮没有连接生产数据库。
- 本轮没有改生产服务器。
- 本轮没有启用真实支付。
- `PAYMENT_PROVIDER` 继续保持 `mock`。
