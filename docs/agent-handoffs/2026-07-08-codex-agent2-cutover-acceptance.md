# Codex 验收记录：Agent2 国内 Auth Cutover 草案

日期：2026-07-08
验收人：Codex / 总设计师线程
范围：

- `docs/agent-handoffs/2026-07-08-agent2-domestic-auth-cutover-plan.md`
- `docs/deployment/generated/domestic-auth-cutover-dry-run.sql`
- `docs/deployment/generated/domestic-auth-cutover-rollback.sql`

## 结论

- Agent2 本轮结果可以收。
- 当前产物可以作为“克隆库 / 测试库 dry-run 草案”使用。
- 当前产物不能直接作为生产迁移脚本执行。
- 下一步应先准备非生产克隆库或本地还原库，再执行 dry-run；生产库暂时不要动。

## 认可项

- 主键原则清楚：`auth_identities.id = profiles.id = 旧 Supabase auth.users.id`。
- cutover 后业务表继续引用 `profiles(id)`，不全表改到 `auth_identities(id)`。
- dry-run 脚本包含 Auth 表、token/session 索引、更新触发器、token 原子消费、session 撤销、过期清理函数。
- dry-run 脚本提供 `create_domestic_identity_with_customer_role(...)` 草案，覆盖 identity/profile/customer role 同事务创建。
- `consume_auth_email_token(target_purpose, target_token_hash)` 返回列为 `identity_id`，与 `lib/auth/repository.ts` 的 repository 映射兼容。
- rollback 脚本保守，只把 `profiles.id` 外键指回 `auth.users(id)`，不删除国内 Auth 表、tokens、sessions 或业务数据。
- dry-run 脚本末尾是 `rollback;`，不会持久化演练结果。

## 需要注意

- `create_domestic_identity_with_customer_role(...)` 目前把所有 `unique_violation` 都映射为 `email_already_registered`。dry-run 可接受；生产函数应区分 email 冲突、identity id 冲突、profile 冲突、role 冲突，便于排查。
- 旧用户迁入使用 `pbkdf2_sha256$1$supabase_migrated$reset_required` 作为不可登录占位 hash。这不会触发 SQL check，因为 check 只校验前缀；应用层 `verifyPassword(...)` 会因为迭代次数过低而拒绝登录。这符合“旧用户必须通过邮箱找回/重置进入国内 Auth”的策略。
- rollback 脚本要求所有 `auth_identities.id` 都能在 `auth.users.id` 找到；cutover 后一旦产生 domestic-only 新用户，回滚前必须人工处理这些用户。
- dry-run 尚未在真实克隆库执行，所以不能声称 SQL 运行级通过。

## 验收验证

已执行：

```bash
git diff --check -- docs/agent-handoffs/2026-07-08-agent2-domestic-auth-cutover-plan.md docs/deployment/generated/domestic-auth-cutover-dry-run.sql docs/deployment/generated/domestic-auth-cutover-rollback.sql
```

敏感信息扫描使用本地临时规则执行，完整规则不写入仓库文档，避免把敏感字面值或扫描特征留在记录里。

结果：

- `git diff --check` 通过。
- 敏感信息扫描无命中。

## 下一步

1. 准备一份非生产克隆库或本地还原库，必须包含 `auth.users`、`profiles`、`user_roles`。
2. 按 `docs/deployment/domestic-auth-dry-run-execution-checklist.md` 执行 dry-run。
3. dry-run 通过后，再让 Codex 判断是否需要把 dry-run SQL 拆成正式生产迁移文件。
4. 生产迁移前必须先完成腾讯云 SES 邮件链路 smoke，否则旧用户重置密码无法闭环。
