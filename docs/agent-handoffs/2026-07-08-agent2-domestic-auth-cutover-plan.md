# Agent2 国内 Auth 数据库 Cutover 可执行草案

日期：2026-07-08
执行人：Agent2工程师二号
范围：国内 PostgreSQL / 自建 Auth / `profiles.id` 外键 cutover / dry-run 与 rollback 草案
边界：未连接生产数据库；未执行 SQL；未修改业务代码；未写入密钥、密码、邮箱授权码；未接真实支付。

## 结论

- 当前不能直接生产切国内 Auth。最大阻断仍是 `profiles.id` 外键指向 Supabase `auth.users(id)`，而 Agent1 的注册链路会先创建 `auth_identities` 再插入 `profiles`。
- cutover 的主键原则必须固定为：`auth_identities.id = profiles.id = 旧 Supabase auth.users.id`。
- cutover 后业务表继续引用 `profiles(id)`，不要把订单、报价、商品、通知等业务外键改到 `auth_identities(id)`。
- `domestic-auth-schema.sql` 可作为 Auth 对象基线，但真正 cutover 要分阶段审查：先建 Auth 表/函数，再迁旧用户 UUID，再验证，再切 `profiles.id` 外键，再复验。
- `createIdentityWithCustomerRole(...)` 在国内 PostgreSQL 目标实现里必须改成单事务或数据库函数；当前过渡 repository 逐步插入 identity/profile/role，不满足生产 cutover 条件。

## 已阅读和核对

- `docs/agent-handoffs/2026-07-08-codex-agent1-agent3-acceptance.md`
- `docs/deployment/domestic-postgres-migration-plan.md`
- `docs/deployment/generated/domestic-auth-schema.sql`
- `docs/agent-handoffs/2026-07-08-agent2-domestic-postgres-migration-v2.md`
- `lib/auth/repository.ts`
- `lib/auth/service.ts`
- `supabase/migrations/202606150001_identity.sql`

关键证据：

- `supabase/migrations/202606150001_identity.sql` 创建 `profiles.id uuid primary key references auth.users(id) on delete cascade`。
- `lib/auth/repository.ts` 的 `createIdentityWithCustomerRole(...)` 当前依次 insert `auth_identities`、`profiles`、`user_roles`，不是同一数据库事务。
- `lib/auth/repository.ts` 的 token 消费调用是 `db.rpc("consume_auth_email_token", { target_purpose, target_token_hash })`，返回值被读取为 `{ identityId: row.identity_id }`。
- `docs/deployment/generated/domestic-auth-schema.sql` 当前函数返回列为 `identity_id`，返回形状正确；dry-run 草案会按 repository 调用对象顺序重建为 `target_purpose, target_token_hash`。

## Cutover 分阶段顺序

### 阶段 0：冻结条件

必须人工确认：

- 已在测试/克隆数据库完成演练，不直接在生产首次运行。
- 生产执行窗口内冻结注册、登录、账号资料写入和用户角色写入。
- Supabase `auth.users`、`profiles`、`user_roles`、业务表已有备份。
- 旧 Supabase Auth 用户迁入时保留 UUID，不重新生成用户 id。
- 旧密码不迁移，旧用户通过重置密码或邀请流程进入国内 Auth。

### 阶段 1：创建 Auth 表和函数

对象：

- `public.auth_identities`
- `public.auth_email_tokens`
- `public.auth_sessions`
- `public.auth_set_updated_at()`
- `public.consume_auth_email_token(target_purpose text, target_token_hash text)`
- `public.replace_auth_email_token(...)`
- `public.create_domestic_identity_with_customer_role(...)`
- `public.revoke_auth_session(...)`
- `public.purge_expired_auth_records()`

要求：

- token/session 只存 hash，不存 raw token/raw cookie。
- 同一 `identity_id + purpose` 只允许一个未消费 token。
- `consume_auth_email_token` 必须原子 update 并返回 `identity_id`。

### 阶段 2：旧用户身份迁移

迁移策略：

- 对已有 `profiles.id`，必须创建对应 `auth_identities.id`。
- 如果克隆库仍有 Supabase `auth.users`，从 `auth.users.id/email/email_confirmed_at/created_at` 迁入。
- `auth_identities.id` 必须使用旧 `auth.users.id`，不能新生成。
- Supabase 密码 hash 不迁移；旧用户初始 `password_hash` 使用不可登录占位 hash，用户通过重置密码设置新密码。
- 如果 `profiles.id` 找不到对应 `auth_identities.id`，禁止进入外键 cutover。

推荐迁入规则：

```sql
insert into public.auth_identities (id, email, password_hash, email_verified_at, status, created_at)
select
  au.id,
  lower(au.email),
  'pbkdf2_sha256$1$supabase_migrated$reset_required',
  au.email_confirmed_at,
  case when au.email_confirmed_at is null then 'pending_verification' else 'active' end,
  au.created_at
from auth.users au
join public.profiles p on p.id = au.id
where au.email is not null
on conflict (id) do update
set email = excluded.email,
    email_verified_at = coalesce(public.auth_identities.email_verified_at, excluded.email_verified_at),
    updated_at = now();
```

说明：

- 占位 hash 的迭代数小于当前代码允许的最低值，`verifyPassword(...)` 会返回 false，不会让用户用未知密码登录。
- 已验证邮箱用户可以走找回密码；未验证邮箱用户需要重新验证或由管理员触发邀请。

### 阶段 3：`profiles.id` 外键切换

安全条件：

- `select count(*) from public.profiles p left join public.auth_identities ai on ai.id = p.id where ai.id is null;` 必须为 0。
- `auth_identities.email` 必须唯一且全部小写。
- `profiles.id` 仍是业务主键；业务表外键继续指向 `profiles(id)`。
- 回滚脚本可用，并已确认所有 `profiles.id` 仍存在于 `auth.users(id)`，否则无法回滚到 Supabase Auth 外键。

切换动作：

```sql
alter table public.profiles
  drop constraint if exists profiles_id_fkey;

alter table public.profiles
  add constraint profiles_id_fkey
  foreign key (id) references public.auth_identities(id)
  on delete cascade;
```

### 阶段 4：验证

dry-run 前检查：

- `profiles` orphan 数量为 0。
- `auth_identities` 可创建，email 唯一约束生效。
- `consume_auth_email_token(target_purpose, target_token_hash)` 返回列名为 `identity_id`。
- `create_domestic_identity_with_customer_role(...)` 可以同事务创建 identity/profile/customer role。

dry-run 后检查：

- `profiles.id -> auth_identities(id)` 外键存在。
- `profiles` 行数不变。
- `user_roles` 行数不因 cutover 丢失。
- 插入一条测试 identity/profile/role 后事务可回滚。
- 重复 email 会被唯一约束拦截。
- 同一 identity 同一 purpose 重发 token 不触发 partial unique 冲突。
- `consume_auth_email_token(...)` 第一次返回 `identity_id`，第二次返回 0 行。

## 事务函数草案

目标替代 `createIdentityWithCustomerRole(...)` 的数据库函数：

- 入参：`target_identity_id`、`target_email`、`target_password_hash`、`target_status`、可选 `target_verification_token_hash`、可选 `target_token_expires_at`。
- 同事务创建：
  - `auth_identities`
  - `profiles`
  - `user_roles(customer)`
  - 初始邮箱验证 token hash
- `email` 冲突：抛出唯一约束错误，由 repository 映射为 `email_already_registered`。
- `auth_email_tokens_one_active_per_identity_purpose_idx` 冲突：函数内使用事务级 advisory lock，并先消费旧 token 再插入新 token。
- 不存 raw token；raw token 只由应用层生成并发邮件，数据库只接收 hash。

函数草案已写入：

- `docs/deployment/generated/domestic-auth-cutover-dry-run.sql`

后续代码实现建议：

- `registerEmailAccount(...)` 先生成 identity id、password hash、raw verification token 与 token hash。
- repository 调用 `create_domestic_identity_with_customer_role(...)`，把 token hash 一并写入。
- DB 事务成功后再调用 SES 发邮件。
- 若 SES 发送失败，账号仍处于 `pending_verification`，用户可通过“重发验证邮件”重新发 token；不要在应用层做半截回滚。

## `consume_auth_email_token(...)` 核对结论

repository 调用：

```ts
db.rpc("consume_auth_email_token", {
  target_purpose: input.purpose,
  target_token_hash: input.tokenHash,
});
```

dry-run 函数定义：

```sql
create or replace function public.consume_auth_email_token(
  target_purpose text,
  target_token_hash text
)
returns table(identity_id uuid)
```

结论：

- 参数名与 repository 一致。
- 参数顺序与 repository 调用对象展示一致。
- 返回列为 `identity_id`，可被 repository 映射为 `{ identityId: row.identity_id }`。

## Rollback 原则

rollback 只做保守回退：

- 把 `profiles.id` 外键从 `auth_identities(id)` 指回 `auth.users(id)`。
- 不删除 `auth_identities`、`auth_email_tokens`、`auth_sessions`。
- 不删除国内注册产生的用户数据。

执行前必须确认：

- `auth.users` 仍存在。
- 所有 `profiles.id` 都存在于 `auth.users(id)`。
- 没有仅存在于国内 Auth 的新用户；如果有，必须先人工决定创建对应 Supabase 用户、冻结这些账号或放弃 rollback。

rollback 草案：

- `docs/deployment/generated/domestic-auth-cutover-rollback.sql`

## 给 Codex 的验收清单

dry-run 前：

- 检查 dry-run SQL 不含真实连接串、密钥、邮箱授权码、真实密码。
- 确认 dry-run 在克隆/测试库执行，不在生产库首跑。
- 确认 `auth.users` 导出或克隆可用。
- 确认业务写入已冻结或 dry-run 使用静态快照。

dry-run 后：

- 外键检查 SQL 全部通过。
- `consume_auth_email_token` 一次性消费语义通过。
- `create_domestic_identity_with_customer_role` 原子性测试通过。
- 重复 email、重复 active token 的冲突路径可解释。
- 运行应用测试：Auth unit、workspace settings、注册/验证/登录/找回密码 smoke。

生产执行前人工确认：

- 备份文件位置、恢复人、恢复耗时。
- DNS/SES 邮件链路可用。
- `PAYMENT_PROVIDER=mock`，真实资金入口 blocked。
- Supabase 只读快照保留至少 7 天。
- 回滚脚本已在克隆库验证。

禁止执行：

- 禁止 `drop table auth.users`。
- 禁止删除 `profiles`、`user_roles` 或业务表。
- 禁止重写业务表用户 UUID。
- 禁止迁移或输出 Supabase 密码 hash。
- 禁止把 raw token、session cookie、数据库连接串写入日志或报告。
- 禁止接入真实支付、退款、分账。

## 当前是否可以 dry-run

可以进入克隆/测试数据库 dry-run，但不可以生产 cutover。

进入 dry-run 的前置条件：

- 有一份包含 `auth.users`、`profiles`、`user_roles` 的非生产克隆库或本地还原库。
- 确认 SQL 执行账号可创建表、索引、函数、触发器和外键。
- 执行人知道脚本末尾是 `rollback;`，dry-run 不会持久化结果。

仍需人工确认：

- 旧用户迁移名单与邮箱唯一性。
- 是否允许已验证旧用户直接 `status='active'` 并要求首次重置密码。
- 生产执行窗口和冻结策略。
- rollback 时如何处理 cutover 后新增的国内 Auth-only 用户。
