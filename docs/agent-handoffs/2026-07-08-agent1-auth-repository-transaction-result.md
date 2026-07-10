# Agent 1 Auth Repository 事务函数改造结果

日期：2026-07-08
执行人：Agent 1 工程师一号
范围：国内 Auth repository / service / 单元测试

## 结论
- 已完成：repository 关键注册、token 替换、token 消费、session 撤销路径已对齐数据库 RPC/事务函数边界。
- 未执行：没有连接生产库，没有执行迁移，没有改支付配置，没有写入任何密钥。
- 风险：`revoke_identity_sessions(...)` 是本轮代码约定的函数边界，当前 cutover dry-run SQL 尚未包含，需要 Agent2 补 SQL 后才能真实运行 reset-password session 批量撤销。

## 改动文件
- `lib/auth/repository.ts`
- `lib/auth/service.ts`
- `tests/unit/auth/domestic-token-flow.test.ts`
- `tests/unit/auth/domestic-repository.test.ts`
- `docs/agent-handoffs/2026-07-08-agent1-auth-repository-transaction-result.md`

## 已闭环
1. 注册事务函数
   - `createIdentityWithCustomerRole(...)` 不再分步 insert `auth_identities`、`profiles`、`user_roles`。
   - 改为调用 `create_domestic_identity_with_customer_role(...)`。
   - 注册首封邮箱验证 token hash 也随同一个 RPC 入参传入，避免 identity 创建成功但 token 创建失败。
   - RPC 返回 `email_already_registered:*` 或 `23505` 时映射为 `email_already_registered`，保持页面行为不变。

2. Token 替换
   - `replaceEmailToken(...)` 改为调用 `replace_auth_email_token(...)`。
   - 重发验证邮件、找回密码邮件继续只把 raw token 放进邮件链接，repository 只接收 token hash。

3. Token 原子消费
   - `consumeEmailTokenOnce(...)` 继续调用 `consume_auth_email_token(...)`。
   - 服务层保持一次消费失败即返回 `token_invalid_or_expired`，不再有 find 后 consume 的应用层窗口。

4. Session 撤销
   - 单 session 撤销改为 `revoke_auth_session(...)`。
   - reset password 后的 identity 旧 session 批量撤销改为 `revoke_identity_sessions(...)` 函数边界。
   - `resetPasswordWithToken(...)` 仍在成功更新密码后调用 session 撤销。

5. 当前用户识别
   - `getCurrentDomesticUser()` 行为未变：无 session、无效 session、disabled、suspended 均返回 `null`。

## 依赖 Agent2 SQL
- 已存在于 `docs/deployment/generated/domestic-auth-cutover-dry-run.sql`：
  - `create_domestic_identity_with_customer_role(...)`
  - `replace_auth_email_token(...)`
  - `consume_auth_email_token(...)`
  - `revoke_auth_session(...)`
- 需要 Agent2 补充：
  - `revoke_identity_sessions(target_identity_id uuid) returns void`
  - 建议语义：
    ```sql
    update public.auth_sessions
    set revoked_at = coalesce(revoked_at, now())
    where identity_id = target_identity_id
      and revoked_at is null;
    ```

## 验证结果
- 通过：`pnpm exec vitest run tests/unit/auth/domestic-auth.test.ts tests/unit/auth/domestic-session.test.ts tests/unit/auth/domestic-token-flow.test.ts`
- 通过：`pnpm exec vitest run tests/unit/auth/domestic-repository.test.ts tests/unit/auth/domestic-token-flow.test.ts`
- 通过：`pnpm typecheck`
- 通过：`pnpm lint -- lib/auth tests/unit/auth`

## 风险
- `createSession(...)` 当前仍是单表 insert，不是 RPC。它不是多表写入，但后续如果 Agent2 希望所有 session 写入都通过函数，可新增 `create_auth_session(...)` 后再切换。
- `updateIdentityPasswordHash(...)` 仍是直接 update；当前 reset 流程是 token 原子消费、密码更新、session 撤销三个 repository 调用。若要把“消费 token + 更新密码 + 撤销 session”做成完全同一数据库事务，需要 Agent2 新增 `reset_identity_password_with_token(...)` 一类函数，并由 service 改为一次调用。
- cutover dry-run SQL 和 minimal schema SQL 的 `consume_auth_email_token` 参数顺序曾出现差异；代码使用命名参数 `target_purpose` / `target_token_hash`，实际 SQL 需保留这两个参数名。
