# Codex 验收记录：Agent2 Auth RPC 对齐

日期：2026-07-09
验收人：Codex / 总设计师线程
范围：

- `docs/deployment/generated/domestic-auth-schema.sql`
- `docs/deployment/generated/domestic-auth-cutover-dry-run.sql`
- `docs/agent-handoffs/2026-07-08-agent2-auth-rpc-alignment-result.md`

## 结论

- Agent2 本轮可以收。
- `domestic-auth-schema.sql` 已补齐 Agent1 repository 当前依赖的 5 个 Auth RPC。
- `domestic-auth-cutover-dry-run.sql` 已补 `revoke_identity_sessions(...)`，并加入 session 撤销验证。
- 本地 Docker 空库结构 dry-run 已通过。
- 仍不能直接生产 cutover；下一步仍是准备包含真实业务数据的非生产克隆库并执行同一 dry-run。

## 核对结果

两个 SQL 文件均包含：

- `create_domestic_identity_with_customer_role(...)`
- `replace_auth_email_token(...)`
- `consume_auth_email_token(...)`
- `revoke_auth_session(...)`
- `revoke_identity_sessions(...)`

关键参数名与 Agent1 repository 对齐：

- `target_identity_id`
- `target_email`
- `target_password_hash`
- `target_status`
- `target_verification_token_hash`
- `target_token_expires_at`
- `target_purpose`
- `target_token_hash`
- `target_expires_at`
- `target_session_hash`

## 本地 dry-run

执行命令：

```bash
docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml up -d

CLONE_DATABASE_URL="<local-docker-dry-run-url>" \
DRY_RUN_PSQL_DOCKER_CONTAINER="mshcode-domestic-auth-dry-run-db" \
  node scripts/run-domestic-auth-dry-run.mjs --confirm-non-production

docker compose -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml down -v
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

## 已执行检查

```bash
rg -n "create or replace function public\\.(create_domestic_identity_with_customer_role|replace_auth_email_token|consume_auth_email_token|revoke_auth_session|revoke_identity_sessions)" docs/deployment/generated/domestic-auth-schema.sql docs/deployment/generated/domestic-auth-cutover-dry-run.sql
git diff --check -- docs/deployment/generated/domestic-auth-schema.sql docs/deployment/generated/domestic-auth-cutover-dry-run.sql docs/agent-handoffs/2026-07-08-agent2-auth-rpc-alignment-result.md
```

结果：

- 函数覆盖扫描通过。
- `git diff --check` 通过。

## 剩余风险

- 本轮 dry-run 只验证最小本地 fixture，不包含真实业务数据。
- 生产前必须在非生产克隆库执行 dry-run。
- `create_domestic_identity_with_customer_role(...)` 仍把所有 `unique_violation` 映射为 `email_already_registered`；生产前可按约束名细化错误。
- 如已有库曾创建旧签名 `consume_auth_email_token(text, text)`，正式迁移脚本可能需要先显式 `drop function` 再创建新签名，避免参数名/顺序混淆。
- 正式生产迁移脚本必须从 dry-run 拆出，不能直接使用末尾带 `rollback;` 的脚本。

## 下一步

1. 准备包含真实业务数据的非生产克隆库。
2. 在克隆库运行 `scripts/run-domestic-auth-dry-run.mjs`。
3. 克隆库通过后，再进入正式迁移脚本拆分和执行窗口设计。
