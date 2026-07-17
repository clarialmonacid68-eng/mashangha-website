# Agent2 国内 PostgreSQL 迁移与权限模型报告

日期：2026-07-08
执行人：Agent2
范围：只读盘点 `supabase/migrations/**`、`lib/domain/**`、`lib/auth/**`、`app/**`、`lib/db/types.ts`；新增迁移文档与最小 Auth SQL 草案。
结论：可以继续推进国内化，但不能直接全量切库。第一步应先把 Agent1 的 Auth 骨架补齐数据库表与 `msh_session -> currentUser` 桥接，再迁核心业务。

## 1. 本轮产出

新增文件：

- `docs/agent-handoffs/2026-07-08-agent2-domestic-postgres-migration.md`
- `docs/deployment/domestic-postgres-migration-plan.md`
- `docs/deployment/generated/domestic-auth-schema.sql`

本轮没有修改：

- `app/**`
- `lib/domain/**`
- `lib/auth/**`
- `supabase/migrations/**`
- `lib/db/types.ts`
- 支付、分账、退款等真实资金相关代码

真实资金保持 blocked。

## 2. 已读文件

重点读取：

- `docs/agent-handoffs/2026-07-08-agent1-domestic-auth-design.md`
- `lib/auth/server.ts`
- `lib/auth/service.ts`
- `supabase/migrations/202606150001_identity.sql`
- `supabase/migrations/202606150002_marketplace.sql`
- `supabase/migrations/202606150003_orders.sql`
- `supabase/migrations/202606150004_governance.sql`
- `supabase/migrations/202606160002_demand_lifecycle.sql`
- `supabase/migrations/202606160003_quote_selection.sql`
- `supabase/migrations/202606160004_mock_payments.sql`
- `supabase/migrations/202606160005_order_collaboration.sql`
- `supabase/migrations/202606160006_acceptance_disputes.sql`
- `supabase/migrations/202606160007_notifications.sql`
- `supabase/migrations/202606170007_products.sql`
- `supabase/migrations/202607050001_disable_mock_payment_confirmation.sql`

辅助扫描：

- `rg "auth.uid|auth.users|create policy|enable row level security|rpc\\(|storage|service_role" supabase lib app`
- `rg "auth.getUser|createClient|createServiceClient|SUPABASE_SERVICE_ROLE_KEY|\\.rpc\\(" app lib`

## 3. Supabase 依赖盘点

### 3.1 `auth.users` 外键

硬依赖点：

- `profiles.id uuid primary key references auth.users(id) on delete cascade`

连带依赖：

- `user_roles.user_id -> profiles(id)`
- `developer_profiles.user_id -> profiles(id)`
- `demands.customer_id -> profiles(id)`
- `demand_attachments.owner_id -> profiles(id)`
- `quotes.developer_id -> profiles(id)`
- `orders.customer_id/developer_id -> profiles(id)`
- `order_messages.sender_id -> profiles(id)`
- `order_attachments.uploader_id -> profiles(id)`
- `deliveries.developer_id -> profiles(id)`
- `order_status_history.actor_id -> profiles(id)`
- `reviews.author_id/subject_id -> profiles(id)`
- `disputes.opened_by/resolved_by -> profiles(id)`
- `dispute_evidence.submitted_by -> profiles(id)`
- `audit_logs.actor_id -> profiles(id)`
- `notifications.recipient_id/actor_id -> profiles(id)`
- `products.seller_id -> profiles(id)`
- `product_purchases.buyer_id/seller_id -> profiles(id)`

推荐：`profiles.id` 继续作为全站用户主键，但外键目标从 `auth.users(id)` 改为 `auth_identities(id)`。迁移旧用户时让 `auth_identities.id = 原 auth.users.id = profiles.id`，最大限度避免订单、报价、商品、通知等全表重写。

### 3.2 `auth.uid()` 使用位置和含义

身份/角色：

- `has_role(required_role)`：检查当前用户角色。
- `apply_for_developer()`：当前用户申请开发者。
- `profiles` RLS：用户读写自己的资料。
- `user_roles` RLS：用户读自己的角色。
- `developer_profiles` RLS：开发者读写自己的认证资料，已审核资料公开。

需求/报价：

- `demands` RLS：客户创建、更新、删除自己的需求；公开需求可读。
- `demand_attachments` RLS：需求客户和附件 owner 可读写。
- `quotes` RLS：开发者本人或需求客户可读；已审核开发者可报价。
- `close_demand(demand_id)`：需求客户关闭需求。
- `select_quote_for_order(quote_id)`：需求客户选标生成订单。

订单/协作：

- `orders`、`order_messages`、`order_attachments`、`deliveries`、`order_status_history`、`supplement_orders` RLS：订单参与方可读/写相应记录。
- `submit_order_delivery`：开发者交付。
- `accept_order_delivery`：客户验收。
- `reject_order_delivery`：客户拒收。
- `open_order_dispute`：订单参与方发起争议。
- `create_order_review`：订单参与方评价。

治理/通知/商品：

- `reviews` RLS：公开评价、作者、被评价人可读。
- `disputes`、`dispute_evidence` RLS：订单参与方可读。
- `notifications` RLS：收件人可读。
- `products`、`product_secrets`、`product_purchases` RLS：卖家/买家/公开商品访问控制。
- `purchase_product`、`confirm_product_purchase`：买家购买和确认商品。

支付：

- `create_mock_payment`：客户创建模拟支付单。
- `confirm_mock_payment`、`close_mock_payment`：由 `service_role` 执行，不依赖 `auth.uid()`。

### 3.3 RLS policies

现有 RLS 基本都依赖 Supabase `authenticated` role + `auth.uid()`。迁到腾讯云 PostgreSQL 后，这套 RLS 不能原样工作，因为：

- 没有 Supabase Auth JWT 自动注入。
- 浏览器不应直连国内数据库。
- `auth.uid()` 函数不存在，除非自行兼容实现。

建议：

- 第一阶段先不以 RLS 为主权限边界，改为服务端统一鉴权与 domain service 条件过滤。
- 后续如要恢复数据库防线，可在事务内设置 `app.current_user_id`，再用 `current_setting('app.current_user_id', true)` 重写 RLS。

### 3.4 RPC / function 清单

应迁到 server-side domain service：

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

可保留为数据库函数：

- `set_updated_at`
- 纯数据触发器和不依赖登录态的内部辅助函数。

支付相关：

- `create_mock_payment`
- `confirm_mock_payment`
- `close_mock_payment`

当前已决定不碰真实资金。迁国内后这些只能保留为“线下付款/人工确认/订单协作状态记录”或逐步废弃，不应接入真实扣款、退款、分账。

### 3.5 `service_role` 依赖场景

数据库权限：

- `governance.sql` 给 `service_role` 授予 public schema/tables/sequences/functions 权限。
- `notifications` 允许 `service_role` 插入/更新。
- `notification_service_select` 给 `service_role` 读通知。
- `grant_product_admin_service_role` 给 `service_role` 审核商品权限。
- Mock 支付确认/关闭授予 `service_role`。

应用代码：

- `lib/auth/server.ts` 的 `createServiceClient()` 使用 `SUPABASE_SERVICE_ROLE_KEY`。
- `lib/auth/service.ts` 的 Agent1 自建 Auth 骨架仍通过 Supabase service client 访问新 auth 表。
- `lib/notifications/repository.ts` 使用 service role 持久化通知。
- `app/admin/**` 大量后台审核/治理读写使用 service client。
- `app/api/files/sign`、`app/api/files/download` 使用 service client 配合用户 client 做文件鉴权。

迁国内后需要替换为：

- 应用侧 PostgreSQL 连接池账号。
- 管理员权限由 `msh_session -> currentUser.roles` 判断。
- 不再暴露类似 service role 的万能密钥给前端。

### 3.6 Storage 相关

本轮只列出，不负责 COS 方案。

表字段：

- `demand_attachments.storage_path`
- `order_attachments.storage_path`
- `dispute_evidence.storage_path`

迁移/配置：

- `202606170006_storage_order_files.sql` 创建 `storage.buckets` 的 `order-files` bucket。

应用：

- `lib/domain/orders/service.ts` 使用 `service.storage.from(...).upload()` 和 `createSignedUrl()`。
- `app/api/files/sign`、`app/api/files/download` 做签名/下载鉴权。

风险：

- 文件下载必须继续校验需求/订单/争议参与方。
- 迁 COS 时只迁 metadata 不够，还要迁真实对象和签名生成逻辑。

## 4. 国内 PostgreSQL 目标 schema 建议

本轮已新增最小 Auth SQL 草案：

- `auth_identities`
- `auth_email_tokens`
- `auth_sessions`
- 索引与 `updated_at` trigger

推荐设计：

1. `auth_identities.id` 是认证主体 UUID。
2. `profiles.id` 沿用原业务用户 UUID，并改为引用 `auth_identities(id)`。
3. 所有现有业务表继续引用 `profiles(id)`，不直接引用 `auth_identities(id)`。
4. 迁移旧用户时保持 UUID 不变：
   - `auth_identities.id = old auth.users.id`
   - `profiles.id = old auth.users.id`
5. Supabase Auth 密码哈希不迁移。旧用户必须通过重置密码或测试临时密码完成新 Auth 初始化。

这样做的理由：

- 业务外键链最短，改动面最小。
- 订单、报价、商品、通知、审计历史可以保持原 UUID。
- Agent1 的 `msh_session` 与现有 `profiles.id` 可以直接对齐。
- 后续如果做数据导入，不需要批量替换所有 `*_id` 字段。

不推荐：

- 新建一套与 `profiles.id` 不同的 auth UUID，再做映射表。这样每次权限判断都要 join，且订单/报价/文件授权更容易出错。

## 5. 权限模型替代方案

推荐第一阶段采用服务端统一鉴权：

1. 从 `msh_session` cookie 读取原始 session token。
2. 计算 `hashToken(rawSessionToken)`。
3. 查询 `auth_sessions`：
   - `session_hash` 匹配；
   - `revoked_at is null`；
   - `expires_at > now()`。
4. join `auth_identities`：
   - `status = active`；
   - `email_verified_at is not null`。
5. join `profiles` 与 `user_roles`，得到：
   - `id`
   - `email`
   - `display_name`
   - `is_suspended`
   - `roles`
6. domain service 显式传入 `currentUser.id`，不要依赖数据库隐式当前用户。

建议新增但本轮不实现：

- `lib/auth/domestic-session.ts` 或并入 `lib/auth/service.ts`
- `getCurrentDomesticUser()`
- `requireDomesticUser()`
- `requireDomesticRole("admin")`

越权高风险点：

- 订单详情、留言、附件、交付：必须校验 `customer_id/developer_id`。
- 报价：开发者本人可创建/撤回；需求客户可读和选标。
- 文件签名：需求附件、订单附件、争议证据都必须先查业务参与方。
- 后台：所有 `admin/**` 和治理 API 必须校验 admin 角色。
- 商品交付内容：`product_secrets`、`product_purchases.delivered_payload` 只能卖家/买家/后台按场景访问。
- 通知：只能收件人读取；后台/系统写入。

## 6. 迁移顺序与停机判断

推荐迁移顺序详见：

- `docs/deployment/domestic-postgres-migration-plan.md`

简版：

1. Auth 表和 `getCurrentDomesticUser()`。
2. 账号迁移：`auth.users -> auth_identities`，UUID 不变。
3. `profiles.id` 外键从 `auth.users` 改为 `auth_identities`。
4. 先迁 workspace/settings，确认登录态可用。
5. 迁需求、报价、订单主流程。
6. 迁后台 admin。
7. 迁商品、通知、审计。
8. 文件迁 COS 由 Agent3 配合完成。
9. 全链路 smoke 通过后再移除 Supabase。

停机判断：

- Auth provider 切换和 `profiles` 外键切换需要短暂停机或至少冻结注册/登录写入。
- 业务表数据导入如果是空库/内测库，可短暂停机执行。
- 正式有用户数据后，必须做只读窗口和回滚计划。

## 7. 需要 Codex 决策项

1. 是否确认 `profiles.id = auth_identities.id` 为长期用户主键方案。
2. 旧测试账号如何初始化密码：统一密码、单独重置邮件、还是手工创建。
3. 第一阶段是否保留 Supabase 双轨登录回滚开关。
4. 是否先只迁 `workspace/settings` 验证新 session，再迁主流程。
5. RLS 第一阶段是否降级为服务端权限边界，后续再补数据库级防线。
6. Mock payment 表是否保留为线下付款记录，还是迁移时标记为 legacy。

## 8. 下一步建议

Codex 应先集成：

1. `docs/deployment/generated/domestic-auth-schema.sql` 对应的真实迁移脚本。
2. `getCurrentDomesticUser()`，让 `msh_session` 能读取当前用户。
3. `/workspace/layout` 和 `/workspace/settings` 的最小新 Auth 接入。
4. Auth/Session 单测：过期、撤销、未验证、禁用、角色读取。

暂时不要做：

- 不要大面积替换 `app/**`。
- 不要删除 Supabase Auth。
- 不要迁文件到 COS。
- 不要接真实支付。

真实资金保持 blocked。

## 9. 自检

已执行：

```bash
git diff --check
```

结果：通过。

未跑全量 build/test。原因：本轮只新增文档和 SQL 草案，未修改 TypeScript、React 页面、domain service 或运行时代码。
