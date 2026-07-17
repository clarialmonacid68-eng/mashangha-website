# 国内认证生产切换执行清单

日期：2026-07-11

## 目的和边界

本清单用于把已经完成的国内 `msh_session` 应用版本切换到生产，并把
`public.profiles(id)` 的父表从 Supabase `auth.users(id)` 改为
`public.auth_identities(id)`。

本次切换仍使用 Supabase PostgreSQL/PostgREST 作为业务数据过渡层，生产环境保持：

```text
DATA_BACKEND=supabase
PAYMENT_PROVIDER=mock
```

不开放模拟付款确认，不接真实支付、代收、托管、退款、结算或分账。

## 需要的文件

按以下顺序使用：

1. `supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql`（线程记录为已执行，必须先只读复核）
2. `supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql`
3. `supabase/migrations/202607100001_domestic_actor_marketplace.sql`
4. `supabase/migrations/202607100002_domestic_actor_orders.sql`
5. `supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql`
6. `docs/deployment/generated/domestic-auth-cutover-rollback.sql`（仅回滚时）

Do not manually reapply `202607110001_domestic_auth_supabase_bootstrap.sql`；
该文件只能按阶段 1 只读复核。由于生产迁移历史与本地目录尚未对齐，本窗口禁止使用
`supabase db push`。其余前向文件必须使用已审核的单文件执行方式，并在执行后立即只读回查。

## 角色

- 执行人：运行数据库命令和应用部署。
- 复核人：核对项目、文件摘要、查询结果和烟测结果。
- 恢复负责人：持有备份恢复权限，并确认恢复耗时。

同一个人可以承担多个角色，但执行前必须把姓名和恢复目标时间写入变更记录。

## 阶段 0：冻结和备份

- [ ] 公告维护窗口。
- [ ] 暂停注册、登录、找回密码、账号资料和角色写入。
- [ ] 暂停需求发布、报价、选标、订单、交付和后台审核写入。
- [ ] Nginx 切到维护页，停止生产 PM2 应用进程，确认没有新请求进入。
- [ ] 等待已开始的应用写事务完成；执行人确认数据库中没有本应用遗留的活跃写事务。
- [ ] 记录当前生产应用 commit、PM2 状态和环境变量名称（不记录值）。
- [ ] 创建数据库全量备份。
- [ ] 恢复负责人确认备份可见、可读取，并给出目标恢复时间。
- [ ] 保留切换前应用包和启动环境，以便先回滚应用。

任一项不能确认时停止。

## 阶段 1：只读预检

### 数据完整性

在生产 SQL 编辑器或已批准的只读连接中执行：

```sql
select
  (select count(*) from auth.users) as auth_user_count,
  (select count(*) from public.profiles) as profile_count,
  (select count(*) from public.auth_identities) as identity_count;

select count(*) as profiles_without_auth_users
from public.profiles p
left join auth.users au on au.id = p.id
where au.id is null;

select count(*) as profiles_without_auth_identities
from public.profiles p
left join public.auth_identities ai on ai.id = p.id
where ai.id is null;

select count(*) as non_lowercase_or_untrimmed_emails
from public.auth_identities
where email <> lower(email) or email <> trim(email);

select count(*) as duplicate_normalized_emails
from (
  select lower(email)
  from public.auth_identities
  group by lower(email)
  having count(*) > 1
) duplicates;

select
  c.conname,
  c.confrelid::regclass::text as referenced_table
from pg_catalog.pg_constraint c
where c.conrelid = 'public.profiles'::regclass
  and c.conname = 'profiles_id_fkey';
```

继续条件：

- 三个计数均为当前已审核值，`profile_count = identity_count`。
- 两个 orphan 查询均为 `0`。
- 邮箱规范和重复查询均为 `0`。
- 当前 `profiles_id_fkey` 指向 `auth.users`，或已幂等指向 `auth_identities`。

### 国内认证 RPC 和权限

```sql
select
  p.oid::regprocedure::text as signature,
  p.prosecdef as security_definer,
  p.proconfig as function_config,
  has_function_privilege('service_role', p.oid, 'execute') as service_execute,
  has_function_privilege('anon', p.oid, 'execute') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
  exists (
    select 1
    from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
    where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ) as public_execute
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'create_domestic_identity_with_customer_role',
    'create_domestic_session',
    'replace_auth_email_token',
    'reset_domestic_password',
    'revoke_auth_session',
    'verify_domestic_email_token'
  )
order by p.proname;

select
  c.relname,
  c.relrowsecurity as rls_enabled,
  has_table_privilege('service_role', c.oid, 'select,insert,update,delete')
    as service_table_access,
  (
    has_table_privilege('anon', c.oid, 'select')
    or has_table_privilege('anon', c.oid, 'insert')
    or has_table_privilege('anon', c.oid, 'update')
    or has_table_privilege('anon', c.oid, 'delete')
  ) as anon_table_access,
  (
    has_table_privilege('authenticated', c.oid, 'select')
    or has_table_privilege('authenticated', c.oid, 'insert')
    or has_table_privilege('authenticated', c.oid, 'update')
    or has_table_privilege('authenticated', c.oid, 'delete')
  ) as authenticated_table_access,
  exists (
    select 1
    from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
    where acl.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
      and acl.grantee = 0
  ) as public_table_access,
  (
    select count(*)
    from pg_catalog.pg_policy policy
    where policy.polrelid = c.oid
  ) as rls_policy_count
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('auth_identities', 'auth_email_tokens', 'auth_sessions')
order by c.relname;
```

继续条件：六个函数全部存在，均为 `security definer`、空 `search_path`，只有
`service_role` 可执行；Auth 表查询必须返回 3 行，均启用 RLS，
`service_table_access=true`、`anon_table_access=false`、
`authenticated_table_access=false`、`public_table_access=false`、
`rls_policy_count=0`。

## 阶段 2：安装最终 Auth RPC 加固

执行：

```bash
corepack pnpm exec supabase db query --linked \
  --file supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql
```

继续条件：

- `verify_domestic_email_token` does not consume a token or activate an identity whose status is `disabled`.
- `create_domestic_session` requires `password_reset_required=false`.
- `reset_domestic_password` clears `password_reset_required` and revokes active Sessions.
- Only `service_role` can execute the three functions.

任一条件不满足时停止，不安装 Actor RPC，不切换外键，也不部署应用。

## 阶段 3：安装 Actor RPC

先执行市场 RPC：

```bash
corepack pnpm exec supabase db query --linked \
  --file supabase/migrations/202607100001_domestic_actor_marketplace.sql
```

再执行订单 RPC：

```bash
corepack pnpm exec supabase db query --linked \
  --file supabase/migrations/202607100002_domestic_actor_orders.sql
```

完成两个文件后，回查全部 Actor 函数及权限：

```sql
select
  p.oid::regprocedure::text as signature,
  p.prosecdef as security_definer,
  p.proconfig as function_config,
  has_function_privilege('service_role', p.oid, 'execute') as service_execute,
  has_function_privilege('anon', p.oid, 'execute') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
  exists (
    select 1
    from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
    where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ) as public_execute
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = any(array[
    'apply_for_developer_as_actor',
    'submit_developer_application_as_actor',
    'create_quote_as_actor',
    'select_quote_for_order_as_actor',
    'create_product_for_review_as_actor',
    'purchase_product_as_actor',
    'submit_order_delivery_as_actor',
    'accept_order_delivery_as_actor',
    'reject_order_delivery_as_actor',
    'open_order_dispute_as_actor',
    'complete_accepted_order_without_settlement_as_actor',
    'create_order_review_as_actor'
  ])
order by signature;
```

继续条件：

- 两个命令均成功。
- 查询必须返回 12 行，与两个迁移实际定义的函数逐一对应。
- 所有 `_as_actor` 函数都是 `security definer`，使用空 `search_path`。
- `service_role` 可执行，`public`、`anon`、`authenticated` 均不可执行。

任一函数缺失或权限不符时停止，不部署应用。

## 阶段 4：切换 Profile 外键

执行：

```bash
corepack pnpm exec supabase db query --linked \
  --file supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql
```

立即回查：

```sql
select
  c.conname,
  c.confrelid::regclass::text as referenced_table,
  c.convalidated,
  pg_get_constraintdef(c.oid) as definition
from pg_catalog.pg_constraint c
where c.conrelid = 'public.profiles'::regclass
  and c.conname = 'profiles_id_fkey';

with profile_id as (
  select a.attnum
  from pg_catalog.pg_attribute a
  where a.attrelid = 'public.profiles'::regclass
    and a.attname = 'id'
    and not a.attisdropped
)
select count(*) as competing_profile_id_foreign_keys
from pg_catalog.pg_constraint c, profile_id
where c.conrelid = 'public.profiles'::regclass
  and c.contype = 'f'
  and profile_id.attnum = any(c.conkey)
  and c.conname <> 'profiles_id_fkey';

select count(*) as profiles_without_auth_identities
from public.profiles p
left join public.auth_identities ai on ai.id = p.id
where ai.id is null;
```

继续条件：唯一外键定义为
`FOREIGN KEY (id) REFERENCES auth_identities(id) ON DELETE CASCADE`、
`convalidated=true`、竞争外键数为 `0`、orphan 数为 `0`。

## 阶段 5：部署国内会话应用

- [ ] 部署已完成全站国内身份切换并通过完整验证的 commit。
- [ ] 保持 `DATA_BACKEND=supabase`。
- [ ] 确认 `SUPABASE_SERVICE_ROLE_KEY` 仅存在于服务器环境。
- [ ] 配置生产认证邮件 provider；发件密钥仅存在于服务器环境。
- [ ] 保持 `PAYMENT_PROVIDER=mock`，模拟付款确认入口仍关闭。
- [ ] 构建成功后再重启 PM2。
- [ ] PM2 显示 online，首页和登录页返回 HTTP 200。

## 阶段 6A：可回滚烟测

此阶段只使用切换前已存在于 `auth.users`、`profiles` 和 `auth_identities` 的测试账号。
不要注册新账号。报告中不得记录密码、原始 token 或完整 Session。

- [ ] QQ、163 和企业邮箱至少各完成一次旧账号找回密码邮件到达测试。
- [ ] 邮箱验证链接可用，重复点击被拒绝。
- [ ] 旧 Supabase 用户收到找回密码邮件，重置后 `password_reset_required=false`。
- [ ] 新旧账号均能登录、刷新恢复 Session、退出后 Session 失效。
- [ ] 客户可发布需求并查看自己的需求。
- [ ] 已审核开发者可报价。
- [ ] 客户可选标，订单直接进入履约状态，不要求付款。
- [ ] 开发者可提交交付，客户可验收或拒绝。
- [ ] 双方可留言、查看附件和发起争议。
- [ ] 管理员可查看用户、需求、开发者、订单和审计页。
- [ ] 页面无“模拟付款确认”或真实支付按钮。

阶段 6A 全部通过后，负责人必须明确作出一次选择：

- 回滚：此时仍可先回滚应用，再运行数据库 FK 回滚。
- 继续：进入阶段 6B，接受自动 FK 回滚边界关闭。

## 阶段 6B：新注册和不可自动回滚分界点

首次成功创建不在 `auth.users` 中的国内账号后，数据库 FK 回滚脚本会按设计拒绝执行。
这不是异常，而是保护国内独有用户不被变成孤儿。

- [ ] 记录“进入不可自动回滚阶段”的人工批准时间和批准人。
- [ ] 使用专用测试邮箱注册新账号。
- [ ] 确认生成 identity、profile、customer role 和验证 token。
- [ ] 确认注册验证邮件到达、链接可用且不可重放。
- [ ] 确认新账号登录、刷新恢复 Session 和退出均正常。
- [ ] 对测试账号进行最小客户流程烟测，不创建真实资金记录。

阶段 6B 失败时保持维护状态并向前修复；不要绕过回滚保护，也不要直接删除或冻结账号来伪造可回滚条件。全部通过后才解除冻结。

## 停止条件

遇到以下任一情况立即停止并保留现场：

- 备份不可见、恢复负责人不在线或恢复时间无法确认。
- 维护页未生效、PM2 未停止或仍有应用写事务。
- 任一用户/profile/identity 计数异常或出现 orphan。
- 当前外键指向未知表。
- Actor RPC 缺失、签名异常，或客户端角色拥有执行权限。
- 邮件无法送达，验证/重置 token 可重放，或 Session 无法撤销。
- 生产构建失败、PM2 不在线、首页/登录页非 HTTP 200。
- 出现真实资金入口或支付 provider 配置漂移。

## 回滚顺序（仅适用于阶段 6B 之前）

1. 重新冻结所有写入。
2. 先回滚应用到切换前版本。
3. 确认没有国内 Auth-only profile/identity；若已产生，自动数据库回滚边界已经关闭。
4. 运行：

```bash
corepack pnpm exec supabase db query --linked \
  --file docs/deployment/generated/domestic-auth-cutover-rollback.sql
```

5. 回查 `profiles_id_fkey` 指向 `auth.users`，并复核 profile/role/业务表计数。
6. 不删除 `auth_identities`、`auth_email_tokens`、`auth_sessions` 或 Actor RPC，保留用于审计和后续恢复。

如果已经创建国内 Auth-only 用户，不得以“冻结”代替映射，因为冻结不会满足外键回滚条件。保持维护状态，先向前修复；若业务决定必须回迁，需要单独设计并审核这些用户到 `auth.users` 的完整映射，不得绕过回滚脚本。
