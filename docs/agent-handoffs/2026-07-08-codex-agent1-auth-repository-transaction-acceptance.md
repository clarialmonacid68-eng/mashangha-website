# Codex 验收记录：Agent1 Auth Repository 事务化

日期：2026-07-08
验收人：Codex / 总设计师线程
范围：

- `lib/auth/repository.ts`
- `lib/auth/service.ts`
- `tests/unit/auth/domestic-token-flow.test.ts`
- `tests/unit/auth/domestic-repository.test.ts`
- `docs/agent-handoffs/2026-07-08-agent1-auth-repository-transaction-result.md`

## 结论

- Agent1 本轮代码方向正确，可以收。
- 注册已从三次应用层 insert 改为调用 `create_domestic_identity_with_customer_role(...)`。
- 注册首封验证 token hash 已进入同一个 repository 调用，避免 identity 创建成功但 token 创建失败。
- 重发验证/找回密码 token 改为 `replace_auth_email_token(...)`。
- token 消费继续使用 `consume_auth_email_token(...)` 原子函数。
- reset password 后撤销旧 session 的边界已改为 `revoke_identity_sessions(...)`。

## 验收命令

已执行：

```bash
pnpm exec vitest run tests/unit/auth/domestic-auth.test.ts tests/unit/auth/domestic-session.test.ts tests/unit/auth/domestic-token-flow.test.ts
pnpm exec vitest run tests/unit/auth/domestic-repository.test.ts tests/unit/auth/domestic-token-flow.test.ts
pnpm typecheck
pnpm lint -- lib/auth tests/unit/auth
```

结果：

- Auth token/session 测试：3 files / 17 tests passed。
- Repository + token flow 测试：2 files / 10 tests passed。
- `pnpm typecheck` 通过。
- `pnpm lint -- lib/auth tests/unit/auth` 通过。

## 认可项

- `DomesticAuthRepository.createIdentityWithCustomerRole(...)` 类型已包含 `verificationToken`，service 调用是类型安全的。
- `tests/unit/auth/domestic-repository.test.ts` 覆盖了：
  - 注册调用 `create_domestic_identity_with_customer_role`。
  - duplicate email 映射为 `email_already_registered`。
  - token 替换调用 `replace_auth_email_token`。
  - identity session 批量撤销调用 `revoke_identity_sessions`。
- `tests/unit/auth/domestic-token-flow.test.ts` 覆盖了：
  - 注册时首封验证 token 进入同一个 repository 调用。
  - token 二次消费失败不重复更新邮箱。
  - 重置密码后撤销旧 session。

## 发现的问题

### P1：正式 schema 草案未包含 Agent1 新依赖的全部函数

`docs/deployment/generated/domestic-auth-cutover-dry-run.sql` 已包含：

- `create_domestic_identity_with_customer_role(...)`
- `replace_auth_email_token(...)`
- `consume_auth_email_token(...)`
- `revoke_auth_session(...)`

但 `docs/deployment/generated/domestic-auth-schema.sql` 当前只包含：

- `consume_auth_email_token(...)`
- `revoke_auth_session(...)`

缺少：

- `create_domestic_identity_with_customer_role(...)`
- `replace_auth_email_token(...)`
- `revoke_identity_sessions(...)`

此外，cutover dry-run SQL 也缺少：

- `revoke_identity_sessions(...)`

影响：

- 本地单测通过，但真实国内库如果只执行 schema 草案，注册、重发验证/找回密码、重置后撤销旧 session 会失败。

处理建议：

- 交给 Agent2 补 SQL，保持数据库边界归 Agent2。
- 补完后重新跑本地 Docker dry-run。

## 下一步

1. 分派 Agent2 补齐 SQL 函数。
2. Codex 重新执行本地 Docker dry-run。
3. 真实克隆库准备好后，再跑真实数据 dry-run。
