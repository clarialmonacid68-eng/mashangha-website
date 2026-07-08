# 国内 PostgreSQL 迁移 Runbook

日期：2026-07-08  
范围：Supabase PostgreSQL / Supabase Auth / RLS / RPC 迁到腾讯云 PostgreSQL + 自建邮箱认证。  
原则：先认证闭环，再迁核心业务，再迁文件与后台；真实资金继续 blocked。

## 0. 目标架构

- Next.js 继续部署在腾讯云服务器。
- PostgreSQL 使用腾讯云 TencentDB for PostgreSQL，浏览器不直连数据库。
- Auth 使用自建邮箱账号密码：`auth_identities`、`auth_email_tokens`、`auth_sessions`。
- 邮件使用腾讯云 SES API 优先，不再依赖 Supabase Auth SMTP。
- 业务用户主键保持 `profiles.id`，并让 `profiles.id = auth_identities.id`。
- 旧 Supabase 用户迁移时保留 UUID：`auth_identities.id = auth.users.id = profiles.id`。
- 权限第一阶段迁到服务端：`msh_session -> currentUser -> domain service 显式传 userId`。
- RLS 不作为第一阶段主权限边界；后续可用 `app.current_user_id` 作为数据库防御层。
- 支付/退款/分账不接真实资金，只保留线下记录、历史归档、mock/blocked 状态。

## 1. Agent1 Auth 方案复核结论

可保留：

- 邮箱规范化、PBKDF2 密码 hash、token hash、`msh_session` cookie 的基本方向。
- 注册、邮箱验证、登录、找回密码都只基于邮箱，不引入手机号、短信 OTP 或第三方 OAuth。
- 腾讯云 SES 作为生产邮件通道的方向。
- `msh_session` 数据库只存 hash，cookie `httpOnly`、`sameSite=lax`、生产 `secure`。

必须调整：

- `lib/auth/service.ts` 当前仍通过 `createServiceClient()` 写 Supabase 表。国内化目标需要抽象为国内 PostgreSQL repository/transaction，不应继续依赖 `SUPABASE_SERVICE_ROLE_KEY`。
- 需要新增 `getCurrentDomesticUser()` / `requireDomesticUser()` / `requireDomesticRole()`，否则工作台、API、后台仍读 Supabase `auth.getUser()`。
- 邮箱 token 写入前需要先撤销同一 `identity_id + purpose` 的旧未消费 token，或使用事务化 upsert。`domestic-auth-schema.sql` 已建议 `auth_email_tokens_one_active_per_identity_purpose_idx`。
- 邮箱验证和重置密码消费 token 应使用原子 update，例如 `consume_auth_email_token()`，避免并发重复消费。
- 重置密码成功后建议撤销该用户所有旧 session，避免旧会话继续有效。
- 登录应检查 `profiles.is_suspended = false` 和 `auth_identities.status = active`，不要只看邮箱验证。
- 后续迁移前要决定默认角色创建策略：注册成功后至少创建 `profiles` 与 `user_roles(customer)`。

## 2. 数据迁移原则

必须保持：

- `auth_identities.id` 是认证主体 UUID。
- `profiles.id` 是业务主体 UUID。
- 迁移后长期保持 `profiles.id = auth_identities.id`。
- 旧用户 UUID 不变，订单、报价、商品、通知、审计历史不重写外键。

原因：

- 当前所有核心业务表间接或直接依赖 `profiles(id)`。
- 如果另建 auth UUID 映射表，会让每个权限判断都多一层 join，订单/文件/通知越权风险更高。
- 保留 UUID 可让历史业务数据和日志继续可追踪。

不迁移：

- Supabase Auth 密码 hash 不迁移。旧用户通过密码重置、邀请链接或管理员设置临时密码迁到新 Auth。
- Supabase JWT/RLS session 不迁移。新会话统一由 `msh_session` 生成。

## 3. 最小 Auth Schema

执行草案：

```bash
psql "$DOMESTIC_DATABASE_URL" -f docs/deployment/generated/domestic-auth-schema.sql
```

最小表：

- `auth_identities`
  - `id uuid primary key`
  - `email text unique not null`
  - `password_hash text not null`
  - `email_verified_at timestamptz`
  - `status in ('pending_verification', 'active', 'disabled')`
  - `created_at` / `updated_at`
- `auth_email_tokens`
  - `identity_id references auth_identities(id) on delete cascade`
  - `purpose in ('email_verification', 'password_reset')`
  - `token_hash unique not null`
  - `expires_at`
  - `consumed_at`
  - partial unique：同一 identity + purpose 只允许一个未消费 token
- `auth_sessions`
  - `identity_id references auth_identities(id) on delete cascade`
  - `session_hash unique not null`
  - `expires_at`
  - `revoked_at`

必要函数：

- `auth_set_updated_at()`：维护 identity 更新时间。
- `consume_auth_email_token(token_hash, purpose)`：原子消费有效 token。
- `revoke_auth_session(session_hash)`：退出登录/撤销会话。
- `purge_expired_auth_records()`：定期清理过期 token/session。

过期策略：

- 邮箱验证 token：24 小时。
- 密码重置 token：30 分钟。
- session：30 天。
- 定时任务：每天执行 `select * from public.purge_expired_auth_records();`。
- 密码重置成功：撤销该 identity 的所有未过期 session。

## 4. Supabase Auth/RLS/RPC 迁移路径

### 4.1 请求链路

目标链路：

1. 浏览器请求 Next.js 页面或 API。
2. 服务端读取 `msh_session` cookie。
3. 对 raw session token 做 SHA-256 hash。
4. 查询 `auth_sessions`：
   - `session_hash` 匹配；
   - `revoked_at is null`；
   - `expires_at > now()`。
5. join `auth_identities`：
   - `status = active`；
   - `email_verified_at is not null`。
6. join `profiles` 与 `user_roles`：
   - `profiles.id = auth_identities.id`；
   - `profiles.is_suspended = false`；
   - roles 返回数组。
7. domain service 显式接收 `currentUser` 或 `userId`，不再调用 `supabase.auth.getUser()`。

建议接口：

```ts
type CurrentUser = {
  email: string;
  id: string;
  isSuspended: boolean;
  roles: Array<'customer' | 'developer' | 'admin'>;
};
```

### 4.2 页面/服务迁移顺序

第一批，验证 session 最小闭环：

- `app/(workspace)/workspace/layout.tsx`
- `app/(workspace)/workspace/settings/page.tsx`
- `lib/domain/settings/queries.ts`

第二批，客户需求：

- `app/(workspace)/workspace/customer/demands/**`
- `app/api/demands/**`
- `lib/domain/demands/service.ts`
- 替代 `createDemandDraft`、`updateDemandDraft`、`submitDemandForReview`、`closeDemand`

第三批，开发者资料与报价：

- `app/(workspace)/workspace/developer/profile/**`
- `app/(workspace)/workspace/developer/demands/**`
- `app/(workspace)/workspace/developer/quotes/**`
- `app/api/developers/apply/route.ts`
- `app/api/demands/[id]/quotes/route.ts`
- `app/api/quotes/[id]/select/route.ts`
- `lib/domain/developers/service.ts`
- `lib/domain/quotes/service.ts`

第四批，订单协作：

- `app/(workspace)/workspace/orders/**`
- `app/api/orders/**`
- `app/api/files/sign/route.ts`
- `app/api/files/download/route.ts`
- `lib/domain/orders/service.ts`
- `lib/domain/disputes/service.ts`

第五批，商品与通知：

- `app/(marketing)/products/**`
- `app/(workspace)/workspace/developer/products/**`
- `app/(workspace)/workspace/purchases/page.tsx`
- `app/(workspace)/workspace/notifications/page.tsx`
- `lib/domain/products/service.ts`
- `lib/domain/notifications/queries.ts`
- `lib/notifications/repository.ts`

第六批，后台：

- `lib/security/audit.ts`
- `app/admin/**`
- `lib/domain/admin/**`

### 4.3 必须改为服务端函数的 RPC

优先改：

- `apply_for_developer`
- `close_demand`
- `select_quote_for_order`
- `submit_order_delivery`
- `accept_order_delivery`
- `reject_order_delivery`
- `open_order_dispute`
- `create_order_review`
- `purchase_product`
- `confirm_product_purchase`

保持为数据库函数或 trigger：

- `set_updated_at`
- `auth_set_updated_at`
- `consume_auth_email_token`
- `revoke_auth_session`
- `purge_expired_auth_records`
- 不依赖登录态的纯数据一致性 trigger

支付相关 RPC：

- `create_mock_payment`
- `confirm_mock_payment`
- `close_mock_payment`

处理建议：不作为真实支付迁移。第一阶段可废弃用户入口，仅保留历史数据/线下记录和管理员审计；若保留函数，也必须只操作 `provider='mock'` 的历史记录。

## 5. 业务表与外键处理

第一阶段执行：

1. 导出 Supabase `auth.users` 的 `id/email/email_confirmed_at/created_at`。
2. 插入 `auth_identities`，id 使用旧 `auth.users.id`。
3. 导入/保留 `profiles`，id 不变。
4. 审核后切换 `profiles.id` 外键：

```sql
alter table public.profiles
  drop constraint if exists profiles_id_fkey;

alter table public.profiles
  add constraint profiles_id_fkey
  foreign key (id) references public.auth_identities(id)
  on delete cascade;
```

后续业务表不改外键：

- `user_roles.user_id -> profiles(id)`
- `developer_profiles.user_id -> profiles(id)`
- `demands.customer_id -> profiles(id)`
- `quotes.developer_id -> profiles(id)`
- `orders.customer_id/developer_id -> profiles(id)`
- `products.seller_id -> profiles(id)`
- `notifications.recipient_id/actor_id -> profiles(id)`

## 6. 真实资金 blocked 处理

当前阶段不得接真实资金：

- 不配置 `PAYMENT_PROVIDER=wechat`。
- 不开启真实扣款、退款、分账、对账。
- 不把 `payments/refunds/profit_shares` 解释为托管资金凭证。

数据库建议：

- `payments`：保留历史/线下记录，新增或沿用 `provider='mock' | 'offline'`，真实渠道字段可为空。
- `refunds`：只记录人工退款审核/线下处理结果，不调用真实退款 API。
- `profit_shares`：只保留历史模拟结算或线下应结算记录，`status` 不得表示真实已打款。
- 新订单选标后直接进入 `in_progress`，延续 `202607050001_disable_mock_payment_confirmation.sql` 的方向。
- 用户侧真实支付入口保持 blocked，页面/API 返回“平台内付款已关闭，请线下确认”。

验收要求：

- `PAYMENT_PROVIDER=mock`。
- `/api/orders/[id]/pay` 不创建真实支付。
- 订单完成可走 `completeAcceptedOrderWithoutPlatformSettlement`。
- 所有真实支付配置留空或未启用。

## 7. 实际执行顺序

### 第一天

1. 冻结方案评审：
   - 确认 `profiles.id = auth_identities.id`。
   - 确认旧密码不迁移。
   - 确认真实资金 blocked。
2. 建本地/测试国内 PostgreSQL：
   - 创建迁移账号和应用账号。
   - 执行 `domestic-auth-schema.sql`。
3. 实现数据库 repository：
   - 替换 `lib/auth/service.ts` 内部的 Supabase service client 依赖。
   - token 生成前撤销旧未消费 token。
   - token 消费用 `consume_auth_email_token()`。
4. 实现 session helper：
   - `getCurrentDomesticUser()`
   - `requireDomesticUser()`
   - `requireDomesticRole('admin')`
5. 首个页面接入：
   - `workspace/layout`
   - `workspace/settings`
6. 必跑检查：
   - `pnpm lint`
   - `pnpm typecheck`
   - `pnpm exec vitest run tests/unit/auth/domestic-auth.test.ts tests/unit/auth/login-page.test.tsx tests/unit/auth/register-page.test.tsx tests/unit/auth/password-recovery-pages.test.tsx`
   - 本地 SQL：`psql "$DOMESTIC_DATABASE_URL" -f docs/deployment/generated/domestic-auth-schema.sql`

### 第二阶段

1. 迁需求/报价：
   - 重写 `close_demand`、`select_quote_for_order` 为服务端事务函数。
   - domain service 显式传 `currentUser.id`。
2. 迁订单协作：
   - 重写交付、验收、拒收、评价、争议。
   - 文件签名前检查订单参与方。
3. 迁商品/通知：
   - `purchase_product`、`confirm_product_purchase` 改服务端事务。
   - 通知 repository 改国内数据库连接。
4. 迁后台：
   - `requireAdmin` 改 domestic session + roles。
   - 后台操作全部写审计。
5. 必跑检查：
   - 认证闭环 smoke。
   - 客户发布需求、管理员审核、开发者报价、客户选标、订单留言、交付、验收、评价。
   - 商品上架审核、购买意向/线下记录。
   - 越权检查：另一用户不能看订单/附件/通知。

### 第三阶段

1. 生产迁移演练：
   - Supabase 只读导出。
   - 国内库导入。
   - 校验行数、外键、用户 UUID。
2. 短暂停机或冻结写入：
   - 切 Auth provider。
   - 切数据库连接。
   - 复跑 smoke。
3. 观察窗口：
   - 至少 7 天保留 Supabase 只读快照。
   - 保留回滚开关。

## 8. 风险清单

| 风险 | 等级 | 说明 | 缓解 |
| --- | --- | --- | --- |
| 旧密码不可迁移 | P0 | Supabase Auth hash 不应直接迁 | 强制重置/邀请/测试临时密码 |
| 工作台仍依赖 Supabase session | P0 | `auth.getUser()` 分布在 app/api/domain | 先迁 layout/settings，再分批迁主流程 |
| RLS 失效 | P0 | 国内库没有 Supabase `auth.uid()` | 第一阶段服务端显式鉴权；后续 GUC RLS |
| RPC 权限逻辑遗漏 | P0 | 选标、交付、验收、争议都有状态机 | 逐个改为服务端事务并加越权测试 |
| service role 泄漏思维延续 | P1 | 当前后台/通知使用 service client | 国内只保留服务器连接池，前端不见密钥 |
| 邮件投递不稳定 | P1 | 之前 Gmail 拒收 Supabase/企业邮邮件 | 腾讯云 SES 模板审核 + 投递日志 |
| 真实资金误开启 | P0 | 资金合规未完成 | `PAYMENT_PROVIDER=mock`，支付入口 blocked |
| 文件授权迁移 | P1 | COS 签名必须校验参与方 | 文件迁移与 Agent3 联动 |

## 9. 验收清单

认证：

- 注册只输入邮箱和密码。
- 注册邮件可送达。
- 验证链接只可使用一次。
- 未验证账号不能登录。
- 登录后生成 `msh_session`。
- 退出后 session revoked。
- 找回密码邮件可送达。
- 重置链接只可使用一次。
- 重置后旧 session 失效。
- 无手机号、短信、OTP、OAuth 入口。

权限：

- `workspace/settings` 显示当前用户角色。
- 客户只能看自己的需求/订单/购买记录。
- 开发者只能看自己的报价/订单/商品草稿。
- 未审核开发者不能报价/上架。
- 管理员页面必须要求 admin role。
- 被封禁用户不能创建需求、报价、商品或订单动作。
- 订单附件、争议附件、商品交付内容都必须校验参与方。

数据：

- `auth_identities.id = profiles.id`。
- 所有业务外键行数与 Supabase 导出一致。
- `auth_email_tokens` 只存 hash，不存 raw token。
- `auth_sessions` 只存 hash，不存 raw cookie。
- 过期清理函数可执行。

资金：

- `PAYMENT_PROVIDER=mock`。
- 真实支付/退款/分账入口不可用。
- `payments/refunds/profit_shares` 只作为历史或线下记录。
- 订单可不经平台支付进入协作和完成。

运维：

- 国内数据库备份开启。
- 应用数据库账号最小权限。
- 邮件发送日志可追踪。
- 应用日志包含 request id。
- 回滚开关和 Supabase 只读快照可用。

## 10. 明确不做

- 不连接或修改生产数据库。
- 不删除 Supabase 代码。
- 不一次性替换全部 `app/**`。
- 不接真实支付。
- 不迁 COS 文件对象，本 runbook 只保留文件授权要求。
- 不把密钥、密码、邮箱授权码写入仓库。
