# 国内 Auth Cutover Dry-run 执行清单

日期：2026-07-08
用途：在非生产克隆库或本地还原库中演练国内 Auth cutover。
边界：不连接生产库；不接真实资金；不写真实密钥；不发送真实邮件。

## 一、前置条件

必须同时满足：

- 有一份非生产克隆库或本地还原库。
- 克隆库包含 `auth.users`、`public.profiles`、`public.user_roles`。
- 执行账号可创建 extension、table、index、function、trigger、foreign key。
- 执行人确认目标库不是生产库。
- 执行前已保存数据库快照或可重新还原。
- 当前阶段 `PAYMENT_PROVIDER=mock`，不触碰真实支付、退款、分账。

如果暂时没有真实克隆库，可以先做本地空库结构演练：

```bash
docker compose \
  -f docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml \
  up -d

CLONE_DATABASE_URL="postgres://postgres:local_dry_run_password@127.0.0.1:55432/mshcode_auth_dry_run" \
DRY_RUN_PSQL_DOCKER_CONTAINER="mshcode-domestic-auth-dry-run-db" \
  node scripts/run-domestic-auth-dry-run.mjs --confirm-non-production
```

说明：

- 这个 Docker 方案只加载 `docs/deployment/generated/domestic-auth-local-fixture.sql` 的最小测试结构。
- 它可以验证 cutover SQL 的基本可运行性和回滚保护。
- 它不能替代真实 Supabase/TencentDB 克隆数据演练。
- 真实生产迁移前仍必须用包含现有业务数据的非生产克隆库跑一次。

禁止：

- 禁止在生产库第一次运行 dry-run。
- 禁止把数据库连接串、密码、Secret、邮箱授权码写入文档或聊天。
- 禁止删除 `auth.users`、`profiles`、`user_roles` 或业务表。
- 禁止修改业务表里的用户 UUID。

## 二、执行前只读检查

在克隆库执行：

```sql
select current_database() as database_name, current_user as db_user;

select to_regclass('auth.users') as auth_users_table;
select to_regclass('public.profiles') as profiles_table;
select to_regclass('public.user_roles') as user_roles_table;

select count(*) as profiles_count from public.profiles;
select count(*) as user_roles_count from public.user_roles;
select count(*) as auth_users_count from auth.users;

select count(*) as profiles_without_auth_users
from public.profiles p
left join auth.users au on au.id = p.id
where au.id is null;

select lower(email) as normalized_email, count(*) as duplicate_count
from auth.users
where email is not null
group by lower(email)
having count(*) > 1
order by duplicate_count desc, normalized_email
limit 20;
```

通过标准：

- 三张表均存在。
- `profiles_without_auth_users = 0`。
- 没有重复的 `lower(email)`；若有重复，先人工定迁移策略，不能继续 cutover。

## 三、执行 dry-run

推荐使用仓库里的受控脚本执行。脚本要求显式确认非生产库，并且会依次执行前置检查、dry-run SQL、回滚后检查：

```bash
CLONE_DATABASE_URL="postgres://..." \
  node scripts/run-domestic-auth-dry-run.mjs --confirm-non-production
```

也可以手动在克隆库执行：

```bash
psql "$CLONE_DATABASE_URL" \
  --set ON_ERROR_STOP=1 \
  --file docs/deployment/generated/domestic-auth-cutover-dry-run.sql
```

预期：

- 脚本没有 error。
- 输出包含 `domestic auth cutover dry-run checks passed; transaction will roll back`。
- 因脚本末尾是 `rollback;`，对象和外键不会持久化。

失败处理：

- 如果出现 `profiles_without_auth_identities`，说明旧用户迁入不完整。
- 如果出现 `duplicate_auth_identity_emails`，说明邮箱唯一性需要人工处理。
- 如果出现 `profiles_id_fkey_target_unexpected`，说明外键目标检查不符合预期。
- 如果出现 `consume_auth_email_token_first_call_failed` 或 second call 相关错误，说明 token 原子消费函数不符合应用层要求。
- 如果出现 `profile_count_changed_after_dry_run`，说明演练中清理测试数据不完整。

## 四、执行后确认 dry-run 未持久化

执行：

```sql
select to_regclass('public.auth_identities') as auth_identities_after_dry_run;
select to_regclass('public.auth_email_tokens') as auth_email_tokens_after_dry_run;
select to_regclass('public.auth_sessions') as auth_sessions_after_dry_run;

select confrelid::regclass::text as profiles_fk_target
from pg_constraint
where conrelid = 'public.profiles'::regclass
  and conname = 'profiles_id_fkey';
```

预期：

- 如果克隆库执行前没有国内 Auth 表，dry-run 后这些表仍应为 `null`。
- `profiles_fk_target` 仍应指向原来的 `auth.users`。
- 如果执行前已经有国内 Auth 表，则对象可能仍存在，但 dry-run 内新增/修改不应持久化；需要对比执行前快照。

## 五、正式迁移前必须补齐

dry-run 通过后，仍不能直接生产执行。生产前必须补齐：

- 将 dry-run SQL 拆成正式迁移脚本，不再使用末尾 `rollback;`。
- 给正式迁移增加执行前备份记录、执行人、执行窗口、回滚负责人。
- 把 `create_domestic_identity_with_customer_role(...)` 的异常映射细分，至少区分：
  - `email_already_registered`
  - `identity_id_conflict`
  - `profile_create_conflict`
  - `role_create_conflict`
- Agent1 repository 改为调用数据库事务函数，而不是应用层分三次插入。
- 腾讯云 SES 发信域名、发件地址、模板已审核，并完成 QQ / 163 / 企业邮箱 smoke。
- 确认旧用户通过找回密码进入国内 Auth 的流程已跑通。

## 六、回滚演练

只有在已经持久化切换过克隆库外键后，才演练 rollback：

```bash
psql "$CLONE_DATABASE_URL" \
  --set ON_ERROR_STOP=1 \
  --file docs/deployment/generated/domestic-auth-cutover-rollback.sql
```

预期：

- 如果所有 `profiles.id` 和 `auth_identities.id` 都仍存在于 `auth.users.id`，rollback 成功。
- 如果存在 domestic-only 用户，rollback 应主动失败，避免把业务用户挂到不存在的 Supabase Auth 用户上。

## 七、Codex 验收标准

Codex 只在以下条件都满足后，才考虑进入生产迁移准备：

- dry-run 在克隆库成功执行。
- dry-run 后确认没有持久化副作用。
- rollback 在克隆库成功演练，或明确记录无法回滚的 domestic-only 用户处理策略。
- Agent1 repository 已改为事务函数调用。
- SES smoke 已证明注册验证、重发验证、找回密码可达 QQ、163、企业邮箱。
- 生产执行窗口、备份、回滚负责人都已确定。
