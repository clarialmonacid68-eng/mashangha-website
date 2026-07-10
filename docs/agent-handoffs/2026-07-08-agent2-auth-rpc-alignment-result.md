# Agent2 Auth RPC 对齐结果

日期：2026-07-09
执行人：Agent2工程师二号
范围：国内 Auth SQL baseline / cutover dry-run / Agent1 repository RPC 边界对齐
边界：未连接生产库；未执行生产 cutover；未写入密钥、数据库连接串、邮箱授权码；未改业务代码；未触碰支付配置。

## 结论

- 已把 `docs/deployment/generated/domestic-auth-schema.sql` 和 `docs/deployment/generated/domestic-auth-cutover-dry-run.sql` 对齐到 Agent1 当前 repository 依赖的 5 个 RPC。
- `consume_auth_email_token(...)` 与 `create_domestic_identity_with_customer_role(...)` 都保持 `returns table(identity_id uuid)`，可被 Agent1 repository 继续读取 `row.identity_id`。
- `domestic-auth-cutover-dry-run.sql` 末尾仍是 `rollback;`，只适合非生产克隆库/测试库演练，不是生产迁移脚本。
- 当前仍不建议生产 cutover；生产前必须先完成非生产 dry-run、备份确认、写入冻结窗口和人工验收。

## 修改文件

- `docs/deployment/generated/domestic-auth-schema.sql`
- `docs/deployment/generated/domestic-auth-cutover-dry-run.sql`
- `docs/agent-handoffs/2026-07-08-agent2-auth-rpc-alignment-result.md`

## 补齐函数

| 函数 | 参数名 | 返回 | 用途 | Agent1 repository 对应 |
| --- | --- | --- | --- | --- |
| `create_domestic_identity_with_customer_role` | `target_identity_id`, `target_email`, `target_password_hash`, `target_status`, `target_verification_token_hash`, `target_token_expires_at` | `table(identity_id uuid)` | 同事务创建 domestic identity、profile、customer role，并可写入首个邮箱验证 token hash | `createIdentityWithCustomerRole(...)` |
| `replace_auth_email_token` | `target_identity_id`, `target_purpose`, `target_token_hash`, `target_expires_at` | `void` | 撤销同一 identity/purpose 旧未消费 token，再插入新 token hash | `replaceEmailToken(...)` |
| `consume_auth_email_token` | `target_purpose`, `target_token_hash` | `table(identity_id uuid)` | 原子消费未过期且未消费 token，返回 identity id | `consumeEmailTokenOnce(...)` |
| `revoke_auth_session` | `target_session_hash` | `void` | 按 session hash 撤销单个 session | `revokeSession(...)` |
| `revoke_identity_sessions` | `target_identity_id` | `void` | 按 identity id 撤销该用户所有未撤销 session | `revokeSessionsForIdentity(...)` |

## Baseline SQL 变化

`domestic-auth-schema.sql` 原本只有：

- `consume_auth_email_token(...)`
- `revoke_auth_session(...)`

本轮补齐：

- `replace_auth_email_token(...)`
- `create_domestic_identity_with_customer_role(...)`
- `revoke_identity_sessions(...)`

同时把 `consume_auth_email_token(...)` 的参数顺序写成：

```sql
target_purpose text,
target_token_hash text
```

这样与 Agent1 repository 的 named args 形状一致：

```ts
{
  target_purpose: input.purpose,
  target_token_hash: input.tokenHash,
}
```

## Dry-run 新增验证

`domestic-auth-cutover-dry-run.sql` 新增：

- 定义 `revoke_identity_sessions(target_identity_id uuid) returns void`。
- 创建测试 session，调用 `revoke_auth_session(target_session_hash)`，验证单个 session 的 `revoked_at is not null`。
- 创建同一测试 identity 的两条 active session。
- 调用 `revoke_identity_sessions(target_identity_id)`。
- 验证该 identity 下 `revoked_at is null` 的 session 数为 0。
- 验证两条 identity-level 测试 session 均被撤销。

脚本末尾仍保留：

```sql
rollback;
```

## 已运行检查

函数覆盖扫描：

```bash
rg -n "create or replace function public\\.(create_domestic_identity_with_customer_role|replace_auth_email_token|consume_auth_email_token|revoke_auth_session|revoke_identity_sessions)" docs/deployment/generated/domestic-auth-schema.sql docs/deployment/generated/domestic-auth-cutover-dry-run.sql
```

结果：通过，两个 SQL 文件都能看到 5 个函数。

空白/格式检查：

```bash
git diff --check -- docs/deployment/generated/domestic-auth-schema.sql docs/deployment/generated/domestic-auth-cutover-dry-run.sql docs/agent-handoffs/2026-07-08-agent2-auth-rpc-alignment-result.md
```

结果：通过，无输出，exit 0。

敏感信息扫描：

- 已使用本地临时规则扫描。
- 完整规则不写入仓库文档，避免把敏感字面值或扫描特征留在记录里。

结果：未发现真实密钥、密码、连接串。

## 仍有风险

- 尚未在非生产 PostgreSQL 克隆库实际执行 dry-run；本轮只完成 SQL 草案对齐和静态检查。
- `create_domestic_identity_with_customer_role(...)` 当前把所有 `unique_violation` 映射为 `email_already_registered`，足够支撑 repository 当前错误处理，但生产迁移前可考虑拆分更精确的约束名判断。
- 如果已有环境曾创建旧签名的 `consume_auth_email_token(target_token_hash text, target_purpose text)`，真实迁移脚本需要评估是否先 `drop function`，避免 Postgres 对同类型参数重命名的限制。
- `profiles.id` 外键 cutover 仍要求所有 `profiles.id` 都存在对应 `auth_identities.id`；这个 P0 条件未通过前不能生产切换。
- 生产前仍需确认写入冻结窗口、备份恢复路径、Supabase 只读快照、SES 投递链路和 rollback 策略。

## 下一步建议

1. 在非生产克隆库执行 `docs/deployment/generated/domestic-auth-cutover-dry-run.sql`。
2. 如果 dry-run 通过，再让 Codex 验收 SQL 输出、函数签名、外键目标和 rollback 状态。
3. 生产 cutover 前单独生成正式迁移脚本，不要直接把 dry-run 脚本用于生产。
