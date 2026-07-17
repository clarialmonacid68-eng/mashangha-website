# Agent3 国内基础设施 / 邮件 / COS / 部署运行复核报告 v2

日期：2026-07-08  
执行人：Agent3 后台管理员  
环境：本地仓库只读复核，未连接生产服务器，未创建云资源  
范围：腾讯云 SES、企业邮箱 SMTP、COS、CVM/PM2/Next.js 环境变量、国内部署 runbook、与 Agent2 数据库迁移衔接

## 结论

- 通过：国内基础设施方向可继续推进，优先顺序应为 SES 邮件稳定性、COS 私有附件签名、TencentDB PostgreSQL。
- 阻断：当前不能直接宣布“国内化完成”。代码仍存在 Supabase Auth/DB/Storage 依赖，COS signer 还未实现，国内 PostgreSQL schema 和权限模型需等 Agent2 定稿。
- 非阻断风险：`lib/auth/email.ts` 当前只实际读取单个 `TENCENTCLOUD_SES_TEMPLATE_ID`；env 模板已预留验证/重置拆分模板，但需要后续代码接入。SMTP provider 当前明确 blocked。
- 支付边界：继续保持 `PAYMENT_PROVIDER=mock`，不接真实资金。

## 执行范围

已阅读：

- `docs/agent-handoffs/2026-07-08-agent1-domestic-auth-design.md`
- `docs/agent-handoffs/2026-07-08-agent2-domestic-postgres-migration.md`
- `docs/deployment/domestic-postgres-migration-plan.md`
- `docs/deployment/tencent-cloud-domestic-infra-runbook.md`
- `docs/deployment/generated/tencent-cloud-domestic-env.example`
- `docs/agent-handoffs/2026-07-08-agent3-domestic-infra-cos-ses.md`
- `docs/deployment/tencent-cloud-server-init.md`
- `lib/auth/email.ts`
- `lib/storage/policy.ts`
- `app/api/files/sign/route.ts`
- `app/api/files/download/route.ts`
- `lib/domain/orders/service.ts`

参考官方文档：

- Tencent Cloud SES `SendEmail` API：https://www.tencentcloud.com/document/product/1084/39408
- Tencent Cloud SES 发信域名配置：https://www.tencentcloud.com/document/product/1084/48862
- Tencent Cloud SES 事件通知：https://www.tencentcloud.com/document/product/1084/39492
- Tencent Cloud COS 预签名 URL：https://cloud.tencent.com/document/product/436/35217
- Tencent Cloud COS 临时密钥：https://cloud.tencent.com/document/product/436/14048
- Supabase Auth SMTP：https://supabase.com/docs/guides/auth/auth-smtp

本轮修改：

- 新增 `docs/agent-handoffs/2026-07-08-agent3-domestic-infra-cos-ses-v2.md`
- 更新 `docs/deployment/tencent-cloud-domestic-infra-runbook.md`
- 更新 `docs/deployment/generated/tencent-cloud-domestic-env.example`

本轮未做：

- 未连接生产服务器。
- 未创建腾讯云 SES/COS/TencentDB 资源。
- 未修改数据库、RLS、RPC 或 Supabase 配置。
- 未修改 `app/**`、`lib/**`、`supabase/**`。
- 未接入真实支付。

## 邮件方案

### 企业邮箱 SMTP

优点：

- 上手快，企业邮箱账号已存在时配置成本低。
- 适合少量人工通知或临时兜底。

缺点：

- 发送额度、异地登录、授权码、连接稳定性、SMTP 超时都可能影响注册链路。
- 投递日志、退信、投诉、频控和审计不如 API 型服务清晰。
- 腾讯云 SES 官方配置提示不建议把企业邮箱域名直接作为 sender domain，避免 DNS 配置冲突。
- 当前代码 `AUTH_EMAIL_PROVIDER=smtp` 会直接抛出 `smtp_provider_not_configured`，不能作为生产默认路径。

定位：

- 只作为应急备用或人工发信渠道，不作为注册验证/找回密码默认通道。

### 腾讯云 SES

优点：

- API 发送可拿到 `RequestId`、`MessageId`，方便排查。
- 支持模板、发信域名、发送统计、退信/投诉事件通知。
- 更适合注册验证、找回密码等触发类邮件。
- 与腾讯云 CVM、DNSPod、CLS、CAM 更容易形成国内运维闭环。

缺点：

- 需要先完成发信域名、DNS、发件地址、模板审核。
- 新域名需要暖发和频控，不能突然放量。
- 当前代码只接了最小 `SendEmail` 能力，事件回调、投递日志、模板拆分还要补。

推荐路径：

1. 首期使用腾讯云 SES 作为唯一生产认证邮件 provider。
2. 发信域名建议使用独立子域，例如 `mail.mshcode.com` 或 `auth.mshcode.com`，不要混用营销邮件域。
3. 模板先用一个通用触发模板上线；后续拆成邮箱验证模板和密码重置模板。
4. 接入 SES 事件通知和应用侧 `auth_email_logs`，把发送、退信、投诉、用户点击验证串起来。

### 为什么当前 Supabase 邮件不稳定

当前风险不是单点代码错误，而是链路不完整：

- 发信链路依赖 Supabase 海外服务，国内邮箱服务商到达率和延迟不可控。
- 如果使用 Supabase 自定义 SMTP，仍需维护外部 SMTP 的额度、声誉、DNS 和错误排查。
- 项目目标是后端能力迁回国内，认证邮件继续走海外 Auth/SMTP 会成为注册、找回密码的上线阻断点。
- Supabase 官方也提示认证邮件需要维护 SPF/DKIM/DMARC、避免营销内容、控制滥用和发送峰值；当前项目还缺这些生产闭环。

## 注册验证 / 找回密码稳定性方案

发信域名：

- 推荐新建独立认证邮件子域：`auth.mshcode.com` 或 `mail.mshcode.com`。
- DNS 必须按 SES 控制台生成值配置：MX、SPF、DKIM、DMARC。
- DMARC 首期建议 `p=none` 观察，稳定后提升到 `quarantine`，不要一开始直接 `reject`。
- 不混用营销邮件和认证邮件，避免声誉互相污染。

模板：

- 验证邮件：短标题、一个主按钮、一个裸链接、24 小时有效说明。
- 找回密码：短标题、一个主按钮、一个裸链接、30 分钟有效说明。
- 不放营销文案、图片堆叠、手机号、短信验证码、电话找回。

日志：

- 发送前写 `auth_email_logs` 或应用日志：`kind`、`to_hash`、`provider`、`template_id`、`request_id`、`message_id`、`status`、`error_code`。
- 不记录明文 token，不在日志输出完整邮箱和 Secret。
- SES 返回失败时记录错误码，便于区分模板未审核、发件身份未验证、频率限制、余额/额度不足、被收件方拒收。

退信和投诉：

- 配置 SES callback，接收 `delivered`、`bounce`、`spamreport`、`deferred`、`dropped`。
- 硬退信邮箱进入临时黑名单，提示用户更换邮箱或人工处理。
- 投诉邮箱停止重发，避免伤害域名声誉。

重发限制：

- 同一邮箱同一动作：60 秒冷却。
- 同一邮箱每日验证/重置邮件上限：10 次。
- 同一 IP 每小时上限：建议 30 次起步。
- 失败提示不泄露账号是否存在，例如“如果邮箱存在，我们会发送邮件”。

Token 策略：

- 邮箱验证 token：24 小时有效，消费后作废。
- 找回密码 token：30 分钟有效，消费后作废。
- 同一用途新 token 生成后，旧未使用 token 应失效。
- token 存数据库只保存 hash，不保存明文。

## COS 对象存储方案

### Bucket

首期建议：

- 私有桶：`mshcode-prod-private-{appid}`
  - 存订单附件、交付附件、争议证据、需求附件、商品交付密钥相关文件。
  - 全部访问走服务端鉴权后签名。
- 公开桶：`mshcode-prod-public-{appid}`，可选
  - 只放头像、公开作品图、产品封面。
  - 如果无法明确公开边界，首期也放私有桶，通过服务端或 CDN 签名访问。

### 对象 Key

建议：

```text
avatars/{userId}/{uuid}-{safeFileName}
developers/{developerId}/portfolio/{uuid}-{safeFileName}
products/{productId}/images/{uuid}-{safeFileName}
demands/{demandId}/{ownerId}/{uuid}-{safeFileName}
orders/{orderId}/messages/{messageId}/{uuid}-{safeFileName}
orders/{orderId}/deliveries/{deliveryId}/{uuid}-{safeFileName}
disputes/{disputeId}/{submitterId}/{uuid}-{safeFileName}
```

原则：

- 不把邮箱、手机号、真实姓名写入 key。
- 只保留净化后的文件名和扩展名。
- key 中包含业务实体 id，便于审计和生命周期管理。

### 权限边界

- COS bucket 默认 private。
- CVM 使用专用 CAM 子账号或角色。
- CAM 仅授予目标 bucket 的 `PutObject`、`GetObject`、`HeadObject`，删除权限单独评估。
- 前端不持有 SecretId/SecretKey。
- 上传/下载均由 Next.js API 先校验业务权限，再签发短时 URL。
- 订单附件下载必须绑定 `orderId + storage_path` 校验，不能只凭 path。

### 生命周期

- 上传签名：300-600 秒。
- 下载签名：300 秒。
- 孤儿对象：保留 7 天后清理。
- 已关闭订单附件：建议保留 180 天。
- 争议证据：建议保留 2 年。
- 删除策略：业务记录先软删除，COS 物理删除延迟执行。

### 当前代码差距

- 当前 `lib/storage/policy.ts` 仍定义 Supabase bucket `order-files`。
- 当前 `app/api/files/sign` 和 `download` 使用 Supabase service client 签名。
- 当前订单附件已具备“用户 RLS client 鉴权 + service role 签名”模式，迁 COS 时应保留同等鉴权顺序。
- 争议证据页目前主要展示 `storage_path`，需要补统一下载 API。

## CVM / PM2 / Next.js 环境变量

完整模板已更新：

```text
docs/deployment/generated/tencent-cloud-domestic-env.example
```

模板只包含变量名、默认非敏感值和说明，不包含真实密钥。

关键分组：

- 应用：`NEXT_PUBLIC_APP_URL`、`NEXT_PUBLIC_SITE_URL`、`PORT`、`HOST`、`NODE_ENV`
- 支付边界：`PAYMENT_PROVIDER=mock`
- 数据库：`DATABASE_URL`、`DATABASE_SSL_MODE`、连接池变量
- 认证：`AUTH_PROVIDER`、`AUTH_SESSION_COOKIE`、token 过期和重发限流
- 邮件：`AUTH_EMAIL_PROVIDER`、`TENCENTCLOUD_SES_*`
- COS：`STORAGE_PROVIDER`、`TENCENTCLOUD_COS_*`
- 过渡：Supabase 变量保留为空位，仅在未完全迁移时使用
- 真实支付：微信支付变量保留为空位，mock 阶段禁止填生产支付配置

## 和 Agent2 数据库迁移的衔接点

必须等待 Agent2 定稿：

- `DATABASE_URL` 指向的 TencentDB 实例和 schema。
- `auth_identities`、`auth_email_tokens`、`auth_sessions` 最终字段。
- `msh_session -> currentUser` 服务端鉴权实现。
- `profiles.id` 是否完全保持旧 Supabase UUID。
- RLS/RPC 是否全部迁到 domain service，哪些保留为数据库函数。
- `order_attachments`、`demand_attachments`、`dispute_evidence` 的 `storage_path` 是否增加 `storage_provider`、`bucket` 字段。

Agent3 可先推进：

- SES 发信域名、模板、env、smoke 清单。
- COS bucket、CAM 最小权限、对象 key 规范、签名 URL 目标行为。
- CVM/PM2/Nginx 部署运行手册。

## 风险清单

| 编号 | 严重级别 | 风险 | 建议 |
| --- | --- | --- | --- |
| R1 | P0 | 认证邮件未完成 SES 发信域名、模板和真实邮箱 smoke | 先完成 SES 配置，QQ/163/企业邮箱逐一验证 |
| R2 | P0 | 国内 DB 未定稿，不能全量切 Supabase | 等 Agent2 schema 和权限模型确认 |
| R3 | P1 | COS signer 未实现，当前仍走 Supabase Storage | 新建技术分支先覆盖订单附件上传/下载 |
| R4 | P1 | `TENCENTCLOUD_SES_TEMPLATE_ID` 与拆分模板变量不一致 | 首期用通用模板，后续补代码按 kind 选择模板 |
| R5 | P1 | 退信/投诉未接回应用侧日志 | 配置 SES callback 和 `auth_email_logs` |
| R6 | P2 | 生产 CVM 资源较小，构建可能内存不足 | 保留 swap，优先本地构建或 release 目录发布 |
| R7 | P0 | 真实支付配置误填 | 保持 `PAYMENT_PROVIDER=mock`，微信支付变量为空 |

## 验收清单

SES：

- 发信域名已验证，MX/SPF/DKIM/DMARC 正确。
- 发件地址已审核。
- 验证和重置模板已审核。
- QQ、163、企业邮箱均能收到验证邮件和重置邮件。
- SES 控制台可查发送成功、失败、退信、投诉。
- 应用日志可关联 `RequestId` / `MessageId`。

COS：

- 私有 bucket 创建完成，匿名访问订单附件失败。
- CAM 子账号只拥有目标 bucket 最小权限。
- 测试订单附件上传成功。
- 订单参与方下载成功。
- 非参与方下载失败。
- 冻结订单禁止上传。
- 争议证据下载路径有权限校验。

CVM/PM2：

- `.env.production` 只存在服务器，不进 Git。
- `pnpm build` 成功。
- `pm2 reload ecosystem.config.cjs --update-env` 后服务在线。
- `/`、`/login`、`/register`、`/demands`、`/developers`、`/products` 返回 200 或预期重定向。
- `/admin/*` 未登录或非管理员不能访问。

数据库衔接：

- Agent2 schema 已确认。
- `AUTH_PROVIDER=domestic` 的登录态能进入工作台。
- 业务服务不再依赖浏览器直连 Supabase RLS。
- 迁移窗口和回滚命令已演练。

## 给 Codex / 总设计师的建议

1. 先排 SES 生产配置和真实邮箱 smoke，这是注册、验证、找回密码的最短阻断链路。
2. 再排 Agent2 Auth/DB schema 与 `msh_session -> currentUser`，否则工作台和后台权限无法彻底国内化。
3. COS 先做订单附件技术分支，不要一次覆盖头像、作品、商品、争议全部场景。
4. 模板拆分和邮件日志建议进入下一轮代码任务。
5. 真实支付继续 blocked，所有付款/结算变量保留空值。
