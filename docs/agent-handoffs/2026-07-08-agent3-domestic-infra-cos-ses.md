# Agent 3 国内基础设施方案：COS / SES / 部署切换

日期：2026-07-08
执行人：Agent 3
项目路径：`/Users/yangchao/Desktop/mahcod-website`
范围：腾讯云 COS、腾讯云 SES、国内部署切换方案与环境变量模板

## 1. 结论

本轮只做方案、runbook 和环境变量模板，不直接改生产服务器，不改业务代码，不接真实资金。

建议目标路线：

1. 认证邮件从 Supabase Auth SMTP 迁到腾讯云 SES。
2. 文件从 Supabase Storage 私有 bucket `order-files` 迁到腾讯云 COS 私有 bucket。
3. 应用继续部署在腾讯云 CVM / 轻量应用服务器。
4. 数据库迁移等待 Agent2 的国内 PostgreSQL 方案确认后再接入。
5. 切换必须分阶段完成，不能一次性删除 Supabase 依赖。

当前可立即落地的优先级：

- P0：SES 发件域名、模板、环境变量、注册/找回密码真实邮箱 smoke。
- P1：COS bucket、签名上传/下载 API 的技术验证分支。
- P2：国内 PostgreSQL 与 COS/SES 组合环境的完整 smoke。

真实资金继续保持 blocked。`PAYMENT_PROVIDER` 必须保持 `mock`。

## 2. 已读文件

只读检查过：

- `lib/storage/files.ts`
- `lib/storage/policy.ts`
- `lib/domain/orders/service.ts`
- `app/api/files/sign/route.ts`
- `app/api/files/download/route.ts`
- `lib/auth/email.ts`
- `lib/auth/domestic.ts`
- `lib/auth/service.ts`
- `.env.production.example`
- `docs/deployment/tencent-cloud-preflight.md`
- `docs/deployment/tencent-cloud-server-init.md`
- `docs/agent-handoffs/2026-07-08-agent1-domestic-auth-design.md`

本轮没有修改：

- `app/**`
- `lib/**`
- `README.md`
- `.env.production.example`
- `docs/deployment/domestic-postgres-migration-plan.md`
- `docs/deployment/domestic-auth-schema.sql`
- 任何支付相关文件
- 任何生产服务器配置

## 3. 当前 Supabase Storage 依赖盘点

当前订单文件能力集中在以下位置：

- `lib/storage/policy.ts`
  - `ORDER_FILES_BUCKET = "order-files"`
  - 默认文件上限 `50 MB`
  - 允许类型：pdf、zip、json、markdown、text、jpeg、png、gif
  - 生成路径：`orders/{orderId}/{uuid}-{safeFileName}`
- `app/api/files/sign/route.ts`
  - 客户端请求签名上传。
  - 服务端调用 `createOrderFileUploadRequest`。
- `app/api/files/download/route.ts`
  - 下载前要求 `orderId` 和 `path`。
  - 服务端调用 `createOrderFileDownloadUrl` 后重定向到短时签名 URL。
- `lib/domain/orders/service.ts`
  - 上传前先用调用方 RLS client 校验订单可访问。
  - 订单冻结时禁止上传。
  - 通过 service role 生成 Supabase Storage signed upload URL。
  - 下载前先确认 `order_attachments.storage_path` 属于该订单。
  - 下载 URL 当前有效期 300 秒，上传签名返回文案为 600 秒。
- `app/(workspace)/workspace/orders/[id]/page.tsx`
  - 订单留言、交付附件展示使用 `/api/files/download?orderId=...&path=...`。
- `app/(workspace)/workspace/disputes/[id]/page.tsx`
  - 当前争议证据页只展示 `dispute_evidence.storage_path`，未看到同等下载 API；迁 COS 时需要统一纳入。

当前模式是正确的：浏览器不直接持有服务端密钥，服务端先鉴权，再签发短时 URL。迁移到 COS 时必须保持这个安全形态。

## 4. COS 文件方案

### 4.1 Bucket 建议

建议创建两个 bucket：

- `mshcode-prod-private-{appid}`
  - 私有读写。
  - 存订单附件、交付文件、争议证据、需求附件。
  - 所有访问必须走服务端签名。
- `mshcode-prod-public-{appid}`（可选）
  - 公共读或 CDN 回源。
  - 只放公开展示图，例如开发者作品图、产品封面。
  - 初期也可先不建，全部放私有 bucket 后由服务端控制。

如果初期只建一个 bucket，建议只建私有 bucket，不要为了方便把订单附件设为公开读。

### 4.2 对象 Key 设计

保留现有订单 key 规则，减少数据库字段迁移成本：

```text
orders/{orderId}/{uuid}-{safeFileName}
```

建议扩展：

```text
demands/{demandId}/{ownerId}/{uuid}-{safeFileName}
orders/{orderId}/messages/{messageId}/{uuid}-{safeFileName}
orders/{orderId}/deliveries/{deliveryId}/{uuid}-{safeFileName}
disputes/{disputeId}/{submitterId}/{uuid}-{safeFileName}
products/{productId}/images/{uuid}-{safeFileName}
developers/{developerId}/portfolio/{uuid}-{safeFileName}
```

原则：

- key 不使用用户提交的完整路径。
- 文件名只保留安全字符和扩展名。
- key 中包含业务实体 id，便于审计、生命周期、人工排查。
- 不把邮箱、手机号、真实姓名放入 key。

### 4.3 上传流程

目标 API 形态：

```http
POST /api/files/sign
```

请求：

```json
{
  "orderId": "uuid",
  "fileName": "delivery.zip",
  "contentType": "application/zip",
  "sizeBytes": 1024
}
```

服务端步骤：

1. 读取当前登录态。
2. 校验用户是订单客户、开发者或有后台权限。
3. 校验订单未冻结。
4. 校验文件名、类型、大小。
5. 生成 COS 对象 key。
6. 写上传意图审计日志，可选写入 `file_upload_intents`。
7. 使用腾讯云 COS SDK 或 STS 生成短时 PUT URL。
8. 返回 URL、headers、bucket、key、expiresIn。

建议限制：

- 上传签名有效期：300-600 秒。
- 默认文件上限：50 MB，沿用 `ORDER_FILE_MAX_BYTES=52428800`。
- 生产首期允许类型沿用当前白名单。
- 对同一用户做限频：例如 10 次 / 分钟。

### 4.4 下载流程

目标 API 形态：

```http
GET /api/files/download?orderId=...&path=...
```

服务端步骤：

1. 读取当前登录态。
2. 根据 `orderId` 和 `path` 查询数据库附件记录。
3. 校验 `path` 属于该订单或争议。
4. 校验用户是订单参与方、后台管理员或其他被授权角色。
5. 写下载审计日志。
6. 生成 COS GET 短时签名 URL。
7. 302 重定向或返回 JSON URL。

建议限制：

- 下载签名有效期：300 秒。
- 不允许客户端直接拼 COS URL。
- 不允许只凭 `path` 下载，必须绑定业务 id 校验。

### 4.5 权限策略

COS bucket 权限：

- Bucket ACL：Private。
- 不开匿名读。
- 应用服务器使用专用 CAM 子账号。
- CAM 权限只允许访问对应 bucket 和必要动作：
  - `cos:PutObject`
  - `cos:GetObject`
  - `cos:HeadObject`
  - `cos:DeleteObject`（如确需删除）
  - `cos:OptionsObject`

应用层权限：

- 客户只能访问自己参与订单的附件。
- 开发者只能访问自己参与订单的附件。
- 管理员可以访问后台审核、争议处理所需附件。
- 未审核开发者不能上传报价/交付相关附件。
- 冻结订单禁止继续上传，下载是否允许由治理规则决定，建议后台仍可下载。

### 4.6 生命周期与审计

建议：

- 开启 COS 服务端加密。
- 开启访问日志或投递到 CLS。
- 临时上传失败的孤儿对象定期清理。
- 已取消/关闭订单附件保留 180 天；争议相关附件建议保留更久，例如 2 年。
- 删除应软删除业务记录，COS 物理删除延后执行。

审计字段建议：

- `actor_id`
- `business_type`
- `business_id`
- `object_key`
- `file_name`
- `content_type`
- `size_bytes`
- `action`
- `ip`
- `user_agent`
- `created_at`

## 5. SES 邮件方案

### 5.1 现状

Agent1 已新增 `lib/auth/email.ts`：

- 默认 `AUTH_EMAIL_PROVIDER=tencent-ses`
- 使用腾讯云 SES `SendEmail`
- 支持模板 ID：`TENCENTCLOUD_SES_TEMPLATE_ID`
- 无模板时走 `Simple` 发送 HTML/Text
- 支持 `TENCENTCLOUD_SES_REPLY_TO`

这可以作为国内认证邮件的最小 sender，但还缺生产侧配置和真实送达验收。

### 5.2 生产配置步骤

1. 开通腾讯云 SES。
2. 选择发件地域，建议 `ap-guangzhou`。
3. 添加发信域名，例如 `mail.mshcode.com` 或 `rhcyai.cn` 下的子域。
4. 配置 DNS：
   - SPF
   - DKIM
   - DMARC
   - MX（按腾讯云 SES 要求）
5. 等待域名验证通过。
6. 创建发件地址：
   - `noreply@mshcode.com` 或 `mashanghao@rhcyai.cn`
7. 创建并审核模板：
   - 邮箱验证模板。
   - 密码重置模板。
8. 配置生产环境变量。
9. 发送真实 smoke 邮件到 QQ、163、企业邮箱。

### 5.3 模板建议

邮箱验证：

- 标题：`验证邮箱：请确认你的码上好账号`
- 变量：
  - `title`
  - `action`
  - `link`
- 内容重点：
  - 说明正在注册码上好。
  - 链接 24 小时有效。
  - 非本人操作可忽略。

密码重置：

- 标题：`重置密码：请设置新的码上好账号密码`
- 变量：
  - `title`
  - `action`
  - `link`
- 内容重点：
  - 说明通过绑定邮箱找回。
  - 链接 30 分钟有效。
  - 非本人操作可忽略。

注意：不要出现手机号、短信验证码、电话找回等文案。

### 5.4 企业邮箱 SMTP 的定位

企业邮箱 SMTP 只作为备选，不作为默认。

原因：

- 当前问题本质是注册确认/找回邮件送达稳定性，SES API 更容易形成日志、审计和错误码。
- SMTP 容易受授权码、异地登录、海外连接、限流、邮件头兼容性影响。
- 之前已有企业邮箱与 Supabase SMTP 联动退信/送达异常风险记录。
- SES 更适合作为生产触发类邮件基础设施。

如果未来必须用 SMTP，应单独引入成熟 SMTP 依赖、连接池、超时、重试、退信处理和投递日志，不要临时手写 SMTP。

### 5.5 送达率 Smoke Checklist

每次配置变更后至少测试：

- QQ 邮箱：收到验证邮件，链接可打开。
- 163 邮箱：收到验证邮件，链接可打开。
- 企业邮箱：收到验证邮件，链接可打开。
- QQ 邮箱：收到重置密码邮件，链接可打开。
- 163 邮箱：收到重置密码邮件，链接可打开。
- 企业邮箱：收到重置密码邮件，链接可打开。
- 垃圾箱检查。
- 邮件头检查：SPF/DKIM/DMARC 是否 pass。
- 腾讯云 SES 控制台检查发送成功、失败、退信、投诉。

## 6. 国内部署切换方案

### 6.1 分阶段切换

阶段 0：现状冻结

- 保持腾讯云 CVM + Supabase 托管。
- 不删除 Supabase 环境变量。
- `PAYMENT_PROVIDER=mock`。

阶段 1：认证邮件国内化

- 配置 SES。
- 使用 Agent1 的 sender 完成注册验证与找回密码 smoke。
- 未完成工作台鉴权迁移前，不直接替换生产登录链路。

阶段 2：文件 COS 技术验证

- 创建 COS 私有 bucket。
- 在 feature 分支实现 COS signer。
- 用测试订单完成上传/下载/越权失败验证。
- 通过后再迁移生产文件能力。

阶段 3：数据库国内化

- 等 Agent2 产出腾讯云 PostgreSQL schema。
- 初始化国内 PostgreSQL。
- 重写 Supabase RLS/RPC 依赖。
- 切换核心业务读写。

阶段 4：Supabase 退出

- 确认 Auth、DB、Storage 均已替换。
- 归档 Supabase migration 与旧配置。
- 删除生产 env 中的 Supabase key。

### 6.2 切换窗口

建议低峰窗口：

- 晚上 23:00 - 01:00。
- 提前备份数据库。
- 提前导出 Supabase Storage 文件清单。
- 准备回滚命令。

切换前检查：

- `pnpm typecheck`
- `pnpm test`
- `pnpm build`
- 生产环境变量存在性检查，不输出 secret。
- 首页、登录、注册、需求列表、开发者列表、产品列表 200。

### 6.3 回滚方案

每个阶段都必须可回滚：

- SES 失败：切回 `AUTH_EMAIL_PROVIDER=console` 仅限本地，生产则回到原 Supabase 邮件链路或暂停自助注册。
- COS 失败：保留 Supabase Storage 代码路径，切回 `STORAGE_PROVIDER=supabase`。
- 国内 DB 失败：保留 Supabase DB 环境变量，切回旧部署包。
- 部署失败：PM2 回滚到上一版本构建目录或上一 tar 包。

不建议在同一发布里同时切 Auth、DB、Storage。

## 7. 生产 Smoke Checklist

认证：

- 注册 -> 收验证邮件 -> 点击验证 -> 登录。
- 重发验证邮件 -> 收到新邮件 -> 旧链接不可重复消费。
- 找回密码 -> 收重置邮件 -> 设置新密码 -> 新密码登录。
- 未验证账号不能登录。
- 不存在手机号入口，不存在短信找回入口。

文件：

- 客户在订单留言上传附件成功。
- 开发者提交交付附件成功。
- 订单参与方可以下载附件。
- 非参与方下载失败。
- 冻结订单上传失败。
- 后台管理员在争议/治理场景可下载必要附件。

核心业务：

- 客户发布需求。
- 后台审核需求。
- 开发者认证与报价。
- 客户选择报价生成订单。
- 订单留言、交付、验收、评价。
- 争议入口可用。

商品市场：

- 产品列表和详情可访问。
- 购买意向登记可用。
- 不触发真实支付。
- 页面文案保持人工联系/线下确认。

支付边界：

- `PAYMENT_PROVIDER=mock`。
- 不开放微信支付、退款、分账、资金托管、自动结算。
- 页面不得宣传真实担保交易。

## 8. 风险与需要 Codex 决策项

风险：

- Agent1 Auth 仍未接通工作台鉴权，SES 配置不能单独解决登录后访问工作台问题。
- Agent2 国内 PostgreSQL schema 未完成前，不能全量迁 Supabase。
- COS 迁移需要处理历史 Supabase Storage 文件导出/导入；当前未执行。
- 生产服务器 2GB 内存，构建和迁移脚本可能需要 swap。

需要 Codex 决策：

1. COS 首期是否只做订单附件，还是同时覆盖需求附件、争议证据、产品图片。
2. SES 是否使用 `mshcode.com` 子域作为发件域名，还是继续用 `rhcyai.cn` 企业邮箱域名。
3. 短期自助注册是否继续开放，还是在 SES smoke 通过前改成人工开通。
4. Storage 切换是否设计双写过渡期。

## 9. 自检

计划执行：

```bash
git diff --check
```

本轮只新增文档和 env 示例，不运行全量 build；原因是没有修改应用代码、类型文件或测试文件。

## 10. 下一步建议

Codex 下一步应先集成：

1. Agent2 的国内 Auth/DB schema，与 Agent1 的 `auth_identities` 等表对齐。
2. SES 真实发信配置和 smoke，优先解除注册/找回密码阻断。
3. COS signer 技术验证分支，只覆盖订单附件上传/下载。

真实资金保持 blocked。
