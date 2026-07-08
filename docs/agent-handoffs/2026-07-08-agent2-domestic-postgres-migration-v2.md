# Agent2 国内 PostgreSQL + 自建 Auth 迁移方案复核 v2

日期：2026-07-08  
执行人：Agent2工程师二号  
范围：数据库、鉴权、权限模型、迁移路径、支付 blocked 状态。  
边界：只写文档和 SQL 草案；未连接生产数据库；未修改业务代码；未提交密钥、密码、邮箱授权码。

## 结论

- Agent1 的自建邮箱 Auth 方向可以保留，但当前只是过渡骨架，不能直接作为国内化完成态。
- 用户主键方案应明确固定为：`auth_identities.id = profiles.id = 旧 Supabase auth.users.id`。
- 第一阶段不要复制 Supabase RLS 模型；应把权限收敛到服务端：`msh_session -> currentUser -> domain service 显式传 userId`。
- 现有 RPC 中依赖 `auth.uid()` 的业务函数必须迁为服务端事务函数。
- `payments/refunds/profit_shares` 不迁真实资金能力，只保留历史、mock 或线下记录；真实支付入口继续 blocked。

## 本轮修改文件

- `docs/agent-handoffs/2026-07-08-agent2-domestic-postgres-migration-v2.md`
- `docs/deployment/domestic-postgres-migration-plan.md`
- `docs/deployment/generated/domestic-auth-schema.sql`

未修改：

- `app/**`
- `lib/domain/**`
- `lib/auth/**`
- `supabase/migrations/**`
- `lib/db/types.ts`

## 已阅读和核查

重点读取：

- `docs/agent-handoffs/2026-07-08-agent1-domestic-auth-design.md`
- `docs/agent-handoffs/2026-07-08-agent2-domestic-postgres-migration.md`
- `docs/deployment/domestic-postgres-migration-plan.md`
- `docs/deployment/generated/domestic-auth-schema.sql`
- `lib/auth/domestic.ts`
- `lib/auth/service.ts`
- `lib/auth/server.ts`
- `lib/domain/demands/service.ts`
- `lib/domain/quotes/service.ts`
- `lib/domain/orders/service.ts`
- `lib/domain/products/service.ts`
- `lib/domain/disputes/service.ts`
- `lib/domain/refunds/service.ts`
- `lib/domain/notifications/queries.ts`
- `lib/notifications/repository.ts`
- `lib/domain/admin/**`
- `supabase/migrations/**`

辅助扫描：

- `rg "auth.uid|auth.users|create policy|enable row level security|rpc\\(|service_role" supabase lib app`
- `rg "auth.getUser|createClient|createServiceClient|SUPABASE_SERVICE_ROLE_KEY|\\.rpc\\(" app lib`
- `rg "payments|refunds|profit_shares|PaymentProvider|PAYMENT_PROVIDER|mock|blocked|offline|线下" app lib docs supabase/migrations`

## 1. Agent1 方案复核

### 可保留

- 只保留邮箱账号密码，不采集手机号，不使用短信 OTP，不引入第三方 OAuth。
- 使用腾讯云 SES API 替代 Supabase Auth SMTP。
- PBKDF2 密码 hash 格式：`pbkdf2_sha256$iterations$salt$hash`。
- token 原文只通过邮件发送，数据库只存 SHA-256 hash。
- `msh_session` cookie 的方向：`httpOnly`、`sameSite=lax`、生产 `secure`、数据库只存 session hash。
- 注册、验证、登录、找回密码页面切到 Server Actions 的方向。

### 必须改

1. **数据库访问层必须脱离 Supabase service client。**  
   `lib/auth/service.ts` 当前仍通过 `createServiceClient()` 写 `auth_identities/auth_email_tokens/auth_sessions`。国内化目标必须改成国内 PostgreSQL repository/transaction，不能继续依赖 `SUPABASE_SERVICE_ROLE_KEY`。

2. **必须补 `msh_session -> currentUser`。**  
   目前工作台、API 和 domain service 仍大量调用 `supabase.auth.getUser()`。没有 `getCurrentDomesticUser()` 时，登录页面即使发了 `msh_session`，工作台也不能识别。

3. **token 写入需要先撤销旧 token。**  
   v2 SQL 草案增加了同一 `identity_id + purpose` 只能有一个未消费 token 的 partial unique index。代码必须在重发验证/重置邮件前消费旧 token，或在事务内替换旧 token。

4. **token 消费必须原子化。**  
   当前 `findUsableToken()` 后再 `consumeToken()` 有并发重复消费窗口。建议使用 `consume_auth_email_token(token_hash, purpose)` 原子 update。

5. **重置密码后撤销旧 session。**  
   否则旧浏览器会话仍有效。

6. **登录需要检查业务封禁。**  
   目标 `currentUser` 应 join `profiles.is_suspended`，封禁用户不能进入工作台或发起业务动作。

7. **注册需要同步创建业务身份。**  
   如果 `auth_identities` 创建成功但 `profiles/user_roles` 没创建，后续权限与工作台会断裂。建议同事务创建 `profiles` 和默认 `user_roles(customer)`。

## 2. 主键与迁移原则

明确采用：

- `auth_identities.id`：认证主体 UUID。
- `profiles.id`：业务主体 UUID。
- 长期保持 `auth_identities.id = profiles.id`。
- 旧用户迁移时保持 `auth_identities.id = 旧 auth.users.id = profiles.id`。

理由：

- 当前 `profiles.id` 已被订单、报价、商品、通知、审计等核心表引用。
- 保持 UUID 可避免全表重写 `customer_id/developer_id/seller_id/recipient_id`。
- 权限判断更直接：`currentUser.id` 可直接进入 domain service 条件。

不采用：

- 不新建独立 auth UUID 再用映射表关联 profile。该方案会扩大 join 面和越权风险。
- 不迁 Supabase Auth 密码 hash。旧用户用验证邮件/重置邮件/临时密码迁移。

## 3. 国内 PostgreSQL 最小 Auth 表

已更新：`docs/deployment/generated/domestic-auth-schema.sql`

包含：

- `auth_identities`
  - email lowercase unique
  - status check
  - password hash 格式 check
  - updated_at trigger
- `auth_email_tokens`
  - purpose check
  - token_hash unique
  - unconsumed lookup index
  - expiry index
  - 同一 identity + purpose 只允许一个未消费 token
- `auth_sessions`
  - session_hash unique
  - active lookup index
  - expiry index
- 函数：
  - `consume_auth_email_token`
  - `revoke_auth_session`
  - `purge_expired_auth_records`
- 注释块：
  - `profiles.id` 外键从 `auth.users(id)` 切到 `auth_identities(id)` 的 reviewed cutover SQL。

注意：

- SQL 文件保持 additive，不直接 drop/alter 现有业务表。
- `profiles` 外键切换必须作为单独评审迁移执行。

## 4. 从 Supabase Auth/RLS/RPC 到服务端 Domain Service

### 4.1 新请求链路

目标：

```text
msh_session cookie
  -> hash raw session
  -> auth_sessions
  -> auth_identities
  -> profiles + user_roles
  -> currentUser
  -> domain service 显式传 userId/roles
```

`CurrentUser` 最小形态：

```ts
type CurrentUser = {
  email: string;
  id: string;
  isSuspended: boolean;
  roles: Array<'customer' | 'developer' | 'admin'>;
};
```

### 4.2 先迁页面/服务

第一批：

- `app/(workspace)/workspace/layout.tsx`
- `app/(workspace)/workspace/settings/page.tsx`
- `lib/domain/settings/queries.ts`

原因：这是验证 `msh_session` 能不能进工作台的最小闭环。

第二批：

- `app/(workspace)/workspace/customer/demands/**`
- `app/api/demands/**`
- `lib/domain/demands/service.ts`

第三批：

- `app/(workspace)/workspace/developer/profile/**`
- `app/(workspace)/workspace/developer/demands/**`
- `app/(workspace)/workspace/developer/quotes/**`
- `app/api/developers/apply/route.ts`
- `app/api/demands/[id]/quotes/route.ts`
- `app/api/quotes/[id]/select/route.ts`
- `lib/domain/developers/service.ts`
- `lib/domain/quotes/service.ts`

第四批：

- `app/(workspace)/workspace/orders/**`
- `app/api/orders/**`
- `app/api/files/sign/route.ts`
- `app/api/files/download/route.ts`
- `lib/domain/orders/service.ts`
- `lib/domain/disputes/service.ts`

第五批：

- `app/(marketing)/products/**`
- `app/(workspace)/workspace/developer/products/**`
- `app/(workspace)/workspace/purchases/page.tsx`
- `app/(workspace)/workspace/notifications/page.tsx`
- `lib/domain/products/service.ts`
- `lib/domain/notifications/queries.ts`
- `lib/notifications/repository.ts`

第六批：

- `lib/security/audit.ts`
- `app/admin/**`
- `lib/domain/admin/**`

### 4.3 必须迁出数据库 RPC 的函数

必须改为服务端事务函数：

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

原因：

- 这些函数依赖 `auth.uid()`。
- 国内 PostgreSQL 没有 Supabase Auth 自动注入。
- 浏览器不应直连数据库。
- 业务状态机需要在服务端明确校验 currentUser。

可继续保留为数据库函数：

- `set_updated_at`
- `auth_set_updated_at`
- `consume_auth_email_token`
- `revoke_auth_session`
- `purge_expired_auth_records`
- 不依赖登录态的纯数据一致性 trigger

## 5. RLS 策略

第一阶段不复制 Supabase RLS。

原因：

- 当前策略都依赖 `auth.uid()` 和 Supabase `authenticated` role。
- 国内部署应避免浏览器直连数据库。
- 直接模拟 `auth.uid()` 容易造成“以为有 RLS，实际没有 session 注入”的假安全。

第一阶段权限边界：

- 所有用户请求进入 Next.js server。
- 所有 domain service 显式传 `currentUser.id` 和 `roles`。
- 查询必须包含参与方过滤：
  - 订单：`customer_id = userId or developer_id = userId`
  - 报价：开发者本人或需求客户
  - 文件：需求/订单/争议参与方
  - 通知：`recipient_id = userId`
  - 商品交付内容：买家/卖家/管理员

第二阶段可选防线：

- 事务开始时设置：
  - `select set_config('app.current_user_id', $1, true)`
  - `select set_config('app.current_roles', $2, true)`
- 用 `current_setting('app.current_user_id', true)::uuid` 重写 RLS。

## 6. 真实资金处理建议

当前方向保持：

- 不接微信支付、支付宝、银行卡等真实支付。
- 不做真实退款、真实分账、真实对账。
- `PAYMENT_PROVIDER=mock`。

数据库处理：

- `payments`：历史/mock/线下记录，不能代表平台托管资金。
- `refunds`：人工审核和线下处理记录，不能调用真实退款 API。
- `profit_shares`：模拟结算或线下应结算记录，不能代表真实打款。
- 新订单选标后继续直接进入协作 `in_progress`，延续 `202607050001_disable_mock_payment_confirmation.sql`。
- 用户支付 API/页面继续 blocked。

代码风险：

- `lib/domain/refunds/service.ts` 虽写明 mock，但仍调用 `PaymentProvider.refund()`。迁移时必须保证 provider 只能是 mock/offline，不能通过环境变量误切真实 provider。
- `completeAcceptedOrderWithMockSettlement` 可保留为历史/演示；生产主路径推荐 `completeAcceptedOrderWithoutPlatformSettlement`。

## 7. 执行顺序

### 第一天

1. 确认三项决策：
   - `profiles.id = auth_identities.id`
   - 旧密码不迁移
   - 真实资金 blocked
2. 在测试国内 PostgreSQL 执行：
   - `psql "$DOMESTIC_DATABASE_URL" -f docs/deployment/generated/domestic-auth-schema.sql`
3. 重构 Auth DB access：
   - 国内 PostgreSQL repository
   - token 写入前撤销旧 token
   - token 原子消费
4. 新增 session helper：
   - `getCurrentDomesticUser()`
   - `requireDomesticUser()`
   - `requireDomesticRole('admin')`
5. 迁 `workspace/layout` 和 `workspace/settings`。
6. 跑：
   - `pnpm lint`
   - `pnpm typecheck`
   - `pnpm exec vitest run tests/unit/auth/domestic-auth.test.ts tests/unit/auth/login-page.test.tsx tests/unit/auth/register-page.test.tsx tests/unit/auth/password-recovery-pages.test.tsx`

### 第二阶段

1. 迁需求和报价。
2. 迁订单留言、交付、验收、评价、争议。
3. 迁商品、购买意向、通知。
4. 迁后台 admin。
5. 跑核心业务 smoke：
   - 客户发布需求
   - 管理员审核
   - 开发者报价
   - 客户选标生成订单
   - 订单留言
   - 开发者交付
   - 客户验收
   - 评价
   - 商品上架/审核/购买意向或线下记录

### 第三阶段

1. Supabase 导出只读快照。
2. 国内库导入演练。
3. 校验 UUID、行数、外键。
4. 短暂停机或冻结注册/登录/写入。
5. 切 Auth provider 和 DB 连接。
6. 复跑 smoke。
7. 观察 7 天后再考虑删除 Supabase 依赖。

## 8. 风险清单

| 编号 | 等级 | 风险 | 证据/说明 | 建议 |
| --- | --- | --- | --- | --- |
| R1 | P0 | 工作台不识别 `msh_session` | `app/(workspace)/**` 仍用 `supabase.auth.getUser()` | 先迁 layout/settings |
| R2 | P0 | RLS 失效 | 现有 policy/RPC 依赖 `auth.uid()` | 第一阶段改服务端鉴权 |
| R3 | P0 | 旧密码无法迁 | Supabase Auth hash 不可作为自建 Auth 直接使用 | 走重置/邀请/临时密码 |
| R4 | P0 | RPC 迁移漏权限 | 选标、交付、验收、争议、商品购买依赖数据库函数 | 逐个写服务端事务和越权测试 |
| R5 | P1 | token 重发冲突 | SQL v2 建议同一 purpose 只允许一个未消费 token | 代码先撤销旧 token |
| R6 | P1 | service role 思维延续 | 通知/后台/Auth 仍有 service client | 国内用服务器连接池和角色校验 |
| R7 | P0 | 真实资金误开启 | 退款 service 有 provider 抽象 | provider 限定 mock/offline |
| R8 | P1 | 邮件投递不稳定 | 生产曾出现 Gmail 拒收 Message-ID 问题 | SES 模板+投递日志验收 |
| R9 | P1 | 文件授权丢失 | COS 迁移不在本轮 | 签名前必须查参与方 |

## 9. 验收清单

认证：

- 注册只输入邮箱/密码。
- 验证邮件送达并只可使用一次。
- 未验证账号不能登录。
- 登录后生成 `msh_session`。
- 退出后 session revoked。
- 找回密码邮件送达并只可使用一次。
- 重置密码后旧 session 失效。
- 无手机号、短信、OTP、OAuth 入口。

权限：

- 客户只能读写自己的需求。
- 开发者只能创建/查看自己的报价。
- 需求客户才能选标。
- 订单参与双方才能看订单、留言、附件、交付。
- 开发者才能提交交付；客户才能验收/拒收。
- 订单参与方才能发起争议。
- 作者或订单参与方才能评价。
- 通知只能收件人读取。
- 后台必须 admin role。

数据：

- `auth_identities.id = profiles.id`。
- 业务表外键不重写历史 UUID。
- token/session 只存 hash。
- 过期清理可执行。
- profiles 外键切换有回滚脚本。

资金：

- `PAYMENT_PROVIDER=mock`。
- 真实支付入口 blocked。
- `payments/refunds/profit_shares` 不触发真实渠道。
- 订单能以线下记录/无平台结算方式完成。

## 10. 给 Codex/总设计师的建议

优先级：

1. 立即确认主键原则：`profiles.id = auth_identities.id`。
2. 让 Agent1 补 `getCurrentDomesticUser()` 和 Auth repository，不要继续扩展 Supabase service client。
3. 先迁 `workspace/layout + settings`，验证 `msh_session` 能进工作台。
4. 需求/报价/订单按批次迁，不要一次替换全部 `app/**`。
5. 支付域保持 blocked，只保留历史/线下记录。
6. 迁移前保留 Supabase 双轨回滚和只读快照。

## 未做事项

- 未连接生产数据库。
- 未执行 SQL 到任何数据库。
- 未修改业务代码。
- 未删除 Supabase 相关代码。
- 未接入真实支付。
- 未处理 COS 文件迁移。
