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

1. `supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql`（已执行）
2. `supabase/migrations/202607100001_domestic_actor_marketplace.sql`
3. `supabase/migrations/202607100002_domestic_actor_orders.sql`
4. `supabase/migrations/202607110002_domestic_auth_profiles_cutover.sql`
5. `docs/deployment/generated/domestic-auth-cutover-rollback.sql`（仅回滚时）

由于生产迁移历史与本地目录尚未对齐，本窗口禁止使用 `supabase db push`。每个文件必须
使用已审核的单文件执行方式，并在执行后立即只读回查。

## 角色

- 执行人：运行数据库命令和应用部署。
- 复核人：核对项目、文件摘要、查询结果和烟测结果。
- 恢复负责人：持有备份恢复权限，并确认恢复耗时。

同一个人可以承担多个角色，但执行前必须把姓名和恢复目标时间写入变更记录。

## 阶段 0：冻结和备份

- [ ] 公告维护窗口。
- [ ] 暂停注册、登录、找回密码、账号资料和角色写入。
- [ ] 暂停需求发布、报价、选标、订单、交付和后台审核写入。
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
  has_function_privilege('public', p.oid, 'execute') as public_execute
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
```

继续条件：六个函数全部存在，均为 `security definer`、空 `search_path`，只有
`service_role` 可执行。

## 阶段 2：安装 Actor RPC

先执行市场 RPC：

```bash
corepack pnpm exec supabase db query --linked \
  --file supabase/migrations/202607100001_domestic_actor_marketplace.sql
```

回查市场函数：

```sql
select p.proname
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname like '%_as_actor'
order by p.proname;
```

再执行订单 RPC：

```bash
corepack pnpm exec supabase db query --linked \
  --file supabase/migrations/202607100002_domestic_actor_orders.sql
```

继续条件：

- 两个命令均成功。
- 所有 `_as_actor` 函数都是 `security definer`，使用空 `search_path`。
- `service_role` 可执行，`public`、`anon`、`authenticated` 均不可执行。

任一函数缺失或权限不符时停止，不部署应用。

## 阶段 3：切换 Profile 外键

执行：

```bash
corepack pnpm exec supabase db query --linked \
  --file supabase/migrations/202607110002_domestic_auth_profiles_cutover.sql
```

立即回查：

```sql
select
  c.conname,
  c.confrelid::regclass::text as referenced_table
from pg_catalog.pg_constraint c
where c.conrelid = 'public.profiles'::regclass
  and c.conname = 'profiles_id_fkey';

select count(*) as profiles_without_auth_identities
from public.profiles p
left join public.auth_identities ai on ai.id = p.id
where ai.id is null;
```

继续条件：外键指向 `auth_identities`，orphan 数为 `0`。

## 阶段 4：部署国内会话应用

- [ ] 部署已完成全站国内身份切换并通过完整验证的 commit。
- [ ] 保持 `DATA_BACKEND=supabase`。
- [ ] 确认 `SUPABASE_SERVICE_ROLE_KEY` 仅存在于服务器环境。
- [ ] 配置生产认证邮件 provider；发件密钥仅存在于服务器环境。
- [ ] 保持 `PAYMENT_PROVIDER=mock`，模拟付款确认入口仍关闭。
- [ ] 构建成功后再重启 PM2。
- [ ] PM2 显示 online，首页和登录页返回 HTTP 200。

## 阶段 5：生产烟测

使用专用 `.invalid` 之外的测试邮箱，且不在报告中记录密码、原始 token 或完整 Session。

- [ ] 新邮箱注册后生成国内 identity、profile、customer role 和验证 token。
- [ ] QQ、163 和企业邮箱至少各完成一次验证邮件到达测试。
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

全部通过后解除冻结。

## 停止条件

遇到以下任一情况立即停止并保留现场：

- 备份不可见、恢复负责人不在线或恢复时间无法确认。
- 任一用户/profile/identity 计数异常或出现 orphan。
- 当前外键指向未知表。
- Actor RPC 缺失、签名异常，或客户端角色拥有执行权限。
- 邮件无法送达，验证/重置 token 可重放，或 Session 无法撤销。
- 生产构建失败、PM2 不在线、首页/登录页非 HTTP 200。
- 出现真实资金入口或支付 provider 配置漂移。

## 回滚顺序

1. 重新冻结所有写入。
2. 先回滚应用到切换前版本。
3. 确认没有国内 Auth-only profile/identity；若已产生，禁止直接回切外键。
4. 运行：

```bash
corepack pnpm exec supabase db query --linked \
  --file docs/deployment/generated/domestic-auth-cutover-rollback.sql
```

5. 回查 `profiles_id_fkey` 指向 `auth.users`，并复核 profile/role/业务表计数。
6. 不删除 `auth_identities`、`auth_email_tokens`、`auth_sessions` 或 Actor RPC，保留用于审计和后续恢复。

如果已经创建国内 Auth-only 用户，必须先制定用户映射/冻结方案；不要绕过回滚脚本的安全检查。
