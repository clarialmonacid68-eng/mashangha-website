# Codex 分派记录：Agent1 Auth Repository 事务化

日期：2026-07-08
分派人：Codex / 总设计师线程
接收人：Agent1工程师一号
线程 ID：`019f2048-2c2d-7040-8f14-d2f46f831d56`

## 背景

当前方向：

- 解决注册邮件和找回密码稳定性。
- 不碰真实资金，`PAYMENT_PROVIDER=mock` 不动。
- 后端逐步迁回国内。

Codex 已完成本地空库结构 dry-run：

- `docs/agent-handoffs/2026-07-08-codex-local-domestic-auth-dry-run.md`

Agent2 数据库 cutover 草案：

- `docs/deployment/generated/domestic-auth-cutover-dry-run.sql`
- `docs/agent-handoffs/2026-07-08-agent2-domestic-auth-cutover-plan.md`

## 分派任务

让 Agent1 开始国内 Auth 第 2 个任务：把 Auth repository 的关键写入改成数据库事务函数调用，消除注册、Token、Session 的应用层多步写入风险。

## 需要解决的问题

- `lib/auth/repository.ts` 当前仍通过 `createServiceClient()` 分步写：
  - `auth_identities`
  - `profiles`
  - `user_roles`
- 注册如果 identity 成功但 profile/role 失败，会产生断裂用户。
- token 创建/替换、token 消费、session 撤销需要与 Agent2 SQL 的事务函数语义对齐。

## 明确要求

Agent1 应优先调用数据库事务/RPC 函数：

- `create_domestic_identity_with_customer_role(...)`
- `consume_auth_email_token(...)`

如 SQL 里缺少必要函数，Agent1 不应自行扩大数据库迁移范围，而应：

- 在 repository 里设计清楚接口边界。
- 在 handoff 里明确需要 Agent2 补 SQL。

行为要求：

- `registerEmailAccount` 行为不变。
- 重复邮箱仍映射为 `email_already_registered`。
- `requestPasswordReset` 对不存在、未验证、disabled 账号静默返回。
- `resetPasswordWithToken` 后撤销该 identity 的旧 session。
- `getCurrentDomesticUser()` 当前语义不变。

## 验收命令

Agent1 应运行：

```bash
pnpm exec vitest run tests/unit/auth/domestic-auth.test.ts tests/unit/auth/domestic-session.test.ts tests/unit/auth/domestic-token-flow.test.ts
pnpm typecheck
pnpm lint -- lib/auth tests/unit/auth
```

## 交付物

Agent1 必须写：

- `docs/agent-handoffs/2026-07-08-agent1-auth-repository-transaction-result.md`

内容包括：

- 改动文件。
- 已闭环项。
- 仍依赖 Agent2 SQL 的项。
- 验证命令与结果。
- 风险。

## 禁止事项

- 不提交。
- 不推送。
- 不连接生产库。
- 不写密钥。
- 不改真实支付。
