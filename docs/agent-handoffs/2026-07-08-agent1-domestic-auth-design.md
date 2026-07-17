# Agent 1 国内自建认证与邮件闭环设计与最小实现

日期：2026-07-08
执行人：Agent 1
范围：`app/(auth)/**`、`lib/auth/**`、认证单元测试与本交付文档
目标：替换注册、登录、邮箱验证、找回密码对 Supabase Auth 邮件链路的依赖；不采集手机号，不使用短信。

## 结论

- 邮件方案选择：优先使用腾讯云 SES（邮件推送）`SendEmail` API。
- 企业邮箱 SMTP 结论：不作为默认方案。原因是此前生产验证已出现企业邮箱/Supabase 模板邮件退信风险；SMTP 还需要额外依赖或自维护 SMTP 协议细节，稳定性和审计能力弱于 SES API。
- 最小实现已完成：
  - `lib/auth/domestic.ts`：邮箱规范化、PBKDF2 密码哈希、一次性 token、`msh_session` cookie。
  - `lib/auth/email.ts`：认证邮件内容与腾讯云 SES 发送器，模板优先，Simple 兜底。
  - `lib/auth/service.ts`：注册、重发验证、邮箱验证、登录、请求重置、重置密码。
  - `app/(auth)/actions.ts`：Server Actions 封装，页面不再直接调用 Supabase Auth 邮件能力。
  - `app/(auth)/*` 页面已切到自建 actions。
- 重要边界：当前工作台、API、RLS 仍大量依赖 Supabase `auth.uid()` / `supabase.auth.getUser()`，完整“登录后访问工作台”迁移需要后续统一改 `app/(workspace)/**`、`app/api/**`、RLS 策略和数据库外键，不属于本 Agent 当前边界。

## 生产配置选择

推荐配置：

```env
AUTH_EMAIL_PROVIDER=tencent-ses
TENCENTCLOUD_SECRET_ID=...
TENCENTCLOUD_SECRET_KEY=...
TENCENTCLOUD_SES_ENDPOINT=ses.tencentcloudapi.com
TENCENTCLOUD_SES_REGION=ap-guangzhou
TENCENTCLOUD_SES_FROM_EMAIL=码上好 <mashanghao@rhcyai.cn>
TENCENTCLOUD_SES_REPLY_TO=mashanghao@rhcyai.cn
TENCENTCLOUD_SES_TEMPLATE_ID=已审核模板ID
NEXT_PUBLIC_SITE_URL=https://www.mshcode.com
```

说明：

- 使用腾讯云 SES `SendEmail` 触发类邮件，避免继续依赖 Supabase Auth SMTP。
- 推荐申请两个 SES 模板：邮箱验证、密码重置。模板变量至少包含 `title`、`action`、`link`。
- 代码在缺少 `TENCENTCLOUD_SES_TEMPLATE_ID` 时会走 `Simple` 兜底；但生产应使用已审核模板，减少发送失败风险。
- `AUTH_EMAIL_PROVIDER=console` 仅供本地开发，不用于生产。
- `AUTH_EMAIL_PROVIDER=smtp` 当前明确 blocked；如未来必须使用企业邮箱 SMTP，应单独加入成熟 SMTP 依赖和投递回执监控。

## 数据表设计

最小自建认证表：

```sql
create table public.auth_identities (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  email_verified_at timestamptz,
  status text not null default 'pending_verification'
    check (status in ('pending_verification', 'active', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.auth_email_tokens (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null references public.auth_identities(id) on delete cascade,
  purpose text not null check (purpose in ('email_verification', 'password_reset')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.auth_sessions (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null references public.auth_identities(id) on delete cascade,
  session_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index auth_email_tokens_identity_purpose_idx
  on public.auth_email_tokens (identity_id, purpose, created_at desc);

create index auth_sessions_identity_active_idx
  on public.auth_sessions (identity_id, expires_at)
  where revoked_at is null;
```

密码与 token：

- 密码使用 `pbkdf2_sha256$iterations$salt$hash` 格式；当前迭代次数 `210000`。
- 邮箱验证 token：原文只通过邮件发送一次；数据库只存 SHA-256 hash；有效期 24 小时。
- 密码重置 token：数据库只存 SHA-256 hash；有效期 30 分钟；消费后写 `consumed_at`。
- 会话 cookie：`msh_session`，`httpOnly`、`sameSite=lax`、生产 `secure`，数据库只存 session hash。

后续完整迁移表结构：

- 将 `profiles.id` 从 `references auth.users(id)` 迁到 `references auth_identities(id)`。
- 将 `user_roles.user_id`、`developer_profiles.user_id` 等继续引用 `profiles(id)`。
- 重写 RLS：不能再使用 `auth.uid()`，需通过 `msh_session` 映射当前用户，或迁到国内后端 API 层统一鉴权。

## 注册与邮箱验证流程

1. 用户打开 `/register`。
2. 只输入邮箱、密码、确认密码。
3. Server Action 调用 `registerEmailAccount`：
   - 规范化邮箱。
   - 校验密码至少 8 位。
   - 生成 PBKDF2 密码 hash。
   - 写入 `auth_identities`，状态 `pending_verification`。
   - 写入 `auth_email_tokens`，purpose=`email_verification`。
   - 通过腾讯云 SES 发验证邮件。
4. 页面跳转 `/login?email=...&registered=1`。
5. 用户点击 `/verify?token=...`。
6. 服务端消费 token，写 `email_verified_at`，状态改为 `active`。
7. 成功后跳转 `/login?verified=1`。

验收点：

- 注册会触发验证邮件。
- 验证链接只可使用一次。
- 未验证账号登录返回“邮箱尚未验证”。
- 页面没有手机号、短信验证码入口。

## 登录与退出流程

1. 用户打开 `/login`。
2. 输入邮箱和密码。
3. Server Action 调用 `loginEmailAccount`：
   - 查询 `auth_identities`。
   - 校验 `email_verified_at` 与 `status=active`。
   - 校验 PBKDF2 密码。
   - 写入 `auth_sessions`，数据库仅保存 session hash。
   - 设置 `msh_session` cookie。
4. 页面按安全 `next` 参数跳转；非法外链回退 `/`。
5. `signOutDomesticAction` 清空 `msh_session`。

当前限制：

- 由于工作台仍依赖 Supabase Auth cookie，这个 `msh_session` 还不能让现有工作台 RLS 识别用户。需要后续跨边界迁移。

## 找回密码流程

1. 用户打开 `/forgot-password`。
2. 只输入绑定邮箱。
3. 无论邮箱是否存在，页面统一提示“如果该邮箱已注册，重置邮件将发送到绑定邮箱”，避免撞库。
4. 已验证且 active 的账号会生成 `password_reset` token，并通过腾讯云 SES 发送 `/reset-password?token=...`。
5. 用户打开重置链接，输入新密码和确认密码。
6. 服务端校验 token、更新密码 hash、消费 token。
7. 成功后跳转 `/login?reset=success`。

验收点：

- 客户和开发者都只通过绑定邮箱找回。
- 不采集手机号。
- 不使用短信。
- 不依赖 Supabase Auth reset 邮件。

## 测试覆盖

已新增/更新：

- `tests/unit/auth/domestic-auth.test.ts`
  - 邮箱规范化拒绝手机号。
  - 密码 hash 不存明文，正确验证密码。
  - 一次性 token 原文与 hash 分离。
  - `msh_session` cookie 安全属性。
  - 验证/重置邮件文案不包含手机号、短信、验证码。
- `tests/unit/auth/login-page.test.tsx`
  - 登录保留安全 next。
  - 直接登录回首页。
  - 只提供邮箱密码找回。
  - 注册后可重发验证邮件。
- `tests/unit/auth/register-page.test.tsx`
  - 只采集邮箱和密码。
  - 注册后跳转登录并等待邮箱验证。
- `tests/unit/auth/password-recovery-pages.test.tsx`
  - 找回密码只按邮箱请求。
  - 重置密码必须来自带 token 的邮箱链接。

已执行：

```bash
pnpm exec vitest run tests/unit/auth/domestic-auth.test.ts tests/unit/auth/login-page.test.tsx tests/unit/auth/register-page.test.tsx tests/unit/auth/password-recovery-pages.test.tsx
pnpm typecheck
```

## 后续迁移清单

1. 新增数据库迁移，创建 `auth_identities`、`auth_email_tokens`、`auth_sessions`。
2. 决定 `profiles.id` 是否直接迁到 `auth_identities.id`；这是替换 Supabase Auth 的关键跨边界步骤。
3. 改造工作台和 API 鉴权：从 `msh_session` 获取当前用户，而不是 `supabase.auth.getUser()`。
4. 重写 RLS 或收敛为服务端 API 鉴权；在全部迁移前不要删除 Supabase Auth。
5. 在腾讯云 SES 后台申请并审核邮箱验证/密码重置模板。
6. 生产配置 SES 环境变量后，执行真实邮箱闭环：
   - `/register` -> 收验证邮件 -> `/verify` -> `/login`
   - `/forgot-password` -> 收重置邮件 -> `/reset-password` -> `/login`

## 真实资金状态

- 本次未触碰支付、分账、退款或真实资金能力。
- 所有真实资金能力继续保持 blocked。
