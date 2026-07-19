# 腾讯云国内基础设施 Runbook：SES / COS / TencentDB / CVM

日期：2026-07-08
适用项目：码上好 `mshcode.com`
目标：优先解决注册邮件、邮箱验证、找回密码稳定性；支付保持 mock；后端能力逐步迁回国内。

参考：

- Tencent Cloud SES `SendEmail` API：https://www.tencentcloud.com/document/product/1084/39408
- Tencent Cloud SES 发信域名配置：https://www.tencentcloud.com/document/product/1084/48862
- Tencent Cloud SES 事件通知：https://www.tencentcloud.com/document/product/1084/39492
- Tencent Cloud COS 预签名 URL：https://cloud.tencent.com/document/product/436/35217
- Tencent Cloud COS 临时密钥：https://cloud.tencent.com/document/product/436/14048
- Supabase Auth SMTP：https://supabase.com/docs/guides/auth/auth-smtp

## 1. 总原则

- 不一次性删除 Supabase，按邮件、认证/数据库、文件分阶段替换。
- 不接真实资金，`PAYMENT_PROVIDER=mock` 必须保持。
- 密钥只写服务器 `.env.production`、腾讯云 CAM 或密钥管理，不提交仓库。
- 所有私有文件访问必须经过服务端业务鉴权后签名。
- 注册、验证、找回密码只走邮箱，不采集手机号，不使用短信。
- 单次上线只切一个模块，保留回滚路径。

## 2. 目标架构

- Web：腾讯云 CVM / 轻量应用服务器 + Next.js + Nginx + PM2。
- 邮件：腾讯云 SES。
- 文件：腾讯云 COS，订单附件、需求附件、争议证据和头像使用私有 bucket；作品外部 URL 不迁入 COS。
- 数据库：腾讯云 TencentDB for PostgreSQL，等待 Agent2 schema 定稿。
- 认证：自建邮箱账号密码 + 邮箱验证 + 找回密码。
- 支付：mock / 线下记录 / blocked，不触碰真实资金。

## 3. 准备清单

必须准备：

- 腾讯云账号已实名认证。
- DNS 管理权限可修改 `mshcode.com` 子域记录。
- CVM 可访问 Git 仓库和包管理镜像。
- 生产 `.env.production` 由服务器本地维护，不进 Git。
- 已明确上线窗口和回滚负责人。

参考模板：

```text
docs/deployment/generated/tencent-cloud-domestic-env.example
```

生产建议路径：

```text
/var/www/mshcode/app/.env.production
```

排查环境变量时只输出“已配置/未配置”或脱敏前后 4 位，不输出完整 Secret。

## 4. 邮件方案

### 4.1 方案选择

推荐生产默认使用腾讯云 SES。

企业邮箱 SMTP 的定位：

- 可作为人工兜底或临时应急。
- 不作为注册验证和找回密码默认通道。
- 当前代码 `AUTH_EMAIL_PROVIDER=smtp` 会抛出未配置错误，不能直接上线。

腾讯云 SES 的优势：

- API 返回 `RequestId` / `MessageId`，便于排查。
- 支持发信域名、模板、统计、退信/投诉事件通知。
- 与腾讯云 DNS、CVM、CAM、CLS 更容易组成国内运维闭环。

### 4.2 发信域名

建议新建认证邮件子域：

```text
auth.mshcode.com
```

或：

```text
mail.mshcode.com
```

配置步骤：

1. 开通腾讯云 SES。
2. 在 SES 控制台创建 sender domain。
3. 按控制台值配置 DNS：
   - MX
   - SPF
   - DKIM
   - DMARC
4. 等待验证通过，通常需要数分钟到数小时。
5. 创建发件地址，例如 `noreply@auth.mshcode.com`。

注意：

- 不建议直接使用企业邮箱主域作为 SES sender domain，避免 DNS 配置冲突。
- 认证邮件不要和营销邮件混用域名和 From 地址。
- DMARC 首期建议 `p=none` 观察，稳定后再提升策略。

### 4.3 模板

邮箱验证模板：

- 主题：`验证邮箱：请确认你的码上好账号`
- 变量：`title`、`action`、`link`
- 有效期：24 小时

密码重置模板：

- 主题：`重置密码：请设置新的码上好账号密码`
- 变量：`title`、`action`、`link`
- 有效期：30 分钟

内容要求：

- 只放一个主按钮和一个可复制链接。
- 不放营销文案、图片堆叠、手机号、短信验证码、电话找回。
- 不包含用户输入的昵称、需求标题等可污染内容。

当前代码说明：

- `lib/auth/email.ts` 已实现腾讯云 SES `SendEmail`。
- 当前实际读取 `TENCENTCLOUD_SES_TEMPLATE_ID`。
- env 模板预留了 `TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID` 和 `TENCENTCLOUD_SES_RESET_TEMPLATE_ID`，后续需要代码按 `kind` 选择模板。

### 4.4 稳定性和限流

建议策略：

- 同一邮箱同一动作 60 秒冷却。
- 同一邮箱每日验证/重置邮件最多 10 次。
- 同一 IP 每小时邮件触发最多 30 次起步。
- 同一用途新 token 生成后，旧 token 失效。
- 验证 token 保存 24 小时；重置 token 保存 30 分钟。
- 数据库只保存 token hash，不保存明文 token。

日志建议：

- 记录 `kind`、`to_hash`、`provider`、`template_id`、`request_id`、`message_id`、`status`、`error_code`。
- 不记录完整邮箱、明文 token、SecretId、SecretKey。
- 对 SES 的频率限制、模板错误、发件身份未验证、退信、投诉分别打点。

事件通知：

- 在 SES 控制台配置 callback URL。
- 接收 `delivered`、`bounce`、`spamreport`、`deferred`、`dropped`。
- 硬退信邮箱进入临时黑名单。
- 投诉邮箱停止自动重发，转人工处理。

### 4.5 SES Smoke

每次配置变更后执行：

1. QQ 邮箱注册，验证邮件可收到、可点击。
2. 163 邮箱注册，验证邮件可收到、可点击。
3. 企业邮箱注册，验证邮件可收到、可点击。
4. 三类邮箱分别执行找回密码，重置邮件可收到、可点击。
5. 检查垃圾箱。
6. 检查邮件头 SPF/DKIM/DMARC。
7. 检查 SES 控制台发送成功、失败、退信、投诉。
8. 检查应用日志能用 `RequestId` / `MessageId` 定位。

## 5. COS 配置

### 5.1 Bucket

首期推荐：

```text
mshcode-prod-private-{appid}
```

用途：

- 订单留言附件。
- 开发者交付附件。
- 争议证据。
- 需求附件。
- 商品交付密钥相关私有文件。

可选公开桶：

```text
mshcode-prod-public-{appid}
```

用途仅限：

- 头像。
- 开发者公开作品图。
- 产品封面图。

如果公开边界尚未完全确认，首期只建私有桶，公开图片也通过服务端或 CDN 签名访问。

### 5.2 Bucket 设置

私有桶：

- 访问权限：private。
- 服务端加密：开启。
- 访问日志：开启或投递到 CLS。
- 生命周期：先不自动删除，等业务状态稳定后配置。
- 防盗链：可按需开启，但不作为权限核心。

公开桶：

- 只允许公开读非敏感展示图。
- 禁止存订单、交付、争议、商品密钥。

### 5.3 CAM 最小权限

创建专用 CAM 子账号或角色：

```text
mshcode-prod-app-cos
```

最小动作：

- `cos:PutObject`
- `cos:GetObject`
- `cos:HeadObject`
- `cos:OptionsObject`

删除权限：

- `cos:DeleteObject` 默认不授予。
- 如业务确需删除，必须限定 bucket/prefix，并由后台治理动作触发。

不要给全账户 COS 管理员权限。

### 5.4 对象 Key

建议规则：

```text
avatars/{userId}/{uuid}-{safeFileName}
demands/{demandId}/{ownerId}/{uuid}-{safeFileName}
orders/{orderId}/messages/{messageId}/{uuid}-{safeFileName}
orders/{orderId}/deliveries/{deliveryId}/{uuid}-{safeFileName}
disputes/{disputeId}/{submitterId}/{uuid}-{safeFileName}
```

原则：

- key 不包含邮箱、手机号、真实姓名。
- 文件名只保留安全字符和扩展名。
- key 中包含业务实体 id，便于审计、生命周期和人工排查。
- `developer_profiles.portfolio_url` 与 `portfolio_image_url` 是外部 URL，保持原值，不能把它们作为 COS 对象键迁移。
- 当前产品模型没有图片字段；不要为产品创建 COS 图片前缀或迁移规则。

### 5.5 上传 API 行为

当前订单附件实现：

- `POST /api/files/sign` 先通过订单 Repository 验证国内 Session Actor 是订单参与方，且订单未冻结。
- `STORAGE_PROVIDER=cos` 时，服务端使用 `TENCENTCLOUD_COS_PRIVATE_BUCKET`、`TENCENTCLOUD_COS_REGION` 和仅有最小权限的 CAM 凭证生成 COS PUT 预签名 URL。
- 签名绑定 `Content-Type`；浏览器只拿到 URL、必要请求头、有效期和对象 key，不拿到 COS 或数据库凭证。
- `STORAGE_PROVIDER=supabase` 仅保留给迁移过渡和回滚路径。正式国内切换前必须改为 `cos`，并从应用环境移除 Supabase 凭证。
- `storage_path` 继续只保存对象 key，例如 `orders/{orderId}/{uuid}-{safeFileName}`，绝不保存临时 URL。

正式配置前必须完成：

1. 在私有 Bucket 的 CORS 中仅允许生产站点 Origin、`PUT`/`GET`/`HEAD`/`OPTIONS` 和 `Content-Type` 请求头；不要使用 `*`。
2. CAM 角色只授予目标私有 Bucket 的 `PutObject`、`GetObject`、`HeadObject` 和 `OptionsObject`；不授予删除、列举或账户级管理权限。
3. 用参与方、非参与方、冻结订单和不存在附件四个场景完成测试环境 smoke；只在所有拒绝场景不生成 URL 时才进入对象复制。
4. 维护窗口前完成首轮对象复制，窗口内冻结上传并做最终差异复制；按对象数量、总字节数和抽样 SHA-256 校验。

### 5.6 本地对象预演

`pnpm storage:cos:rehearse` 只读取 `COS_REHEARSAL_ROOT` 下的普通文件，拒绝 URL、目录外路径和符号链接；它不连接 Supabase、COS、数据库或生产服务器。此命令用于先验证对象清单、差异复制逻辑和 SHA-256 校验流程，不能代替正式 COS 迁移工具。

在测试机的隔离目录中依次执行：

```bash
export COS_REHEARSAL_ROOT=/var/lib/mshcode/cos-rehearsal
pnpm storage:cos:rehearse -- --mode plan --source-root source --report-dir reports
pnpm storage:cos:rehearse -- --mode copy --source-root source --target-root target --report-dir reports
pnpm storage:cos:rehearse -- --mode verify --source-root source --target-root target --report-dir reports
```

通过标准：`reports/manifest.jsonl` 中的对象键按字典序排列，`summary.json` 的对象数和总字节数一致，`verify` 不报错。任何不一致都停止后续迁移，不得把该命令的本机目录替换为真实云端 URL。

### 5.7 正式对象迁移命令门禁

真实迁移仅在已批准维护窗口、网站停写且目标 COS 桶确认为全新空桶时执行。迁移机使用独立只读 Supabase Storage token 和最小权限 COS CAM 凭据；两者不得写入应用环境、Git、终端历史或证据模板。

```bash
corepack pnpm run storage:cos:inventory -- --confirm-read-only-source --report-dir "$COS_MIGRATION_REPORT_ROOT/source-$(date -u +%Y%m%dT%H%M%SZ)"
corepack pnpm run storage:cos:copy -- --manifest "$MANIFEST_PATH" --confirm-empty-target --confirm-production-window
corepack pnpm run storage:cos:verify -- --manifest "$MANIFEST_PATH" --confirm-production-window
```

`inventory` 会列举所有源桶、下载并计算每个对象 SHA-256，写出每桶统计、开始/结束时间和清单摘要；发现跨桶同名键、大小不符、无效对象键或任一列表失败时立即停止。`copy` 和 `verify` 不调用 COS 列举、删除或复制 API：它们以清单为唯一对象集合，逐个写入、`HeadObject` 检查大小，再以 `GetObject` 重算 SHA-256。成功时，清单同目录会新增只读的 `copy-summary.json` 与 `verification-summary.json`；开始标记会阻止对同一报告、同一目标桶的重复复制。任何失败都禁止进入数据库最终导出；失败桶不得作为正式切换目标。

目标：

```http
POST /api/files/sign
```

服务端步骤：

1. 读取登录态。
2. 校验当前用户是订单参与方、需求所有者、证据提交者或管理员。
3. 校验业务状态允许上传，例如订单未冻结。
4. 校验文件名、类型、大小。
5. 生成 COS key。
6. 写上传意图日志。
7. 生成短时 PUT URL。
8. 返回 `bucket`、`key`、`url`、`headers`、`expiresIn`。

建议：

- 上传签名有效期 300-600 秒。
- 默认文件上限沿用 `ORDER_FILE_MAX_BYTES=52428800`。
- 生产首期沿用当前文件类型白名单。
- 同一用户上传签名限频。

### 5.6 下载 API 行为

目标：

```http
GET /api/files/download?orderId=...&path=...
```

服务端步骤：

1. 读取登录态。
2. 根据业务 id 和 `storage_path` 查询附件记录。
3. 确认 `storage_path` 属于该订单、需求或争议。
4. 校验用户权限。
5. 写下载审计日志。
6. 生成短时 GET URL。
7. 302 重定向或返回 JSON URL。

要求：

- 下载签名有效期 300 秒。
- 不允许客户端直接拼 COS URL。
- 不允许只凭 `path` 下载。

### 5.8 生命周期

建议：

- 孤儿对象保留 7 天后清理。
- 已关闭订单附件保留 180 天。
- 争议证据保留 2 年。
- 物理删除延迟执行，避免误删影响争议和审计。

## 6. TencentDB for PostgreSQL 衔接

Agent2 负责 schema 和权限模型，本 runbook 只定义基础设施动作。

准备步骤：

1. 创建 TencentDB for PostgreSQL 实例。
2. 开启自动备份。
3. 配置安全组，只允许 CVM 内网访问。
4. 创建迁移账号和应用运行账号，权限分离。
5. 等 Agent2 SQL 定稿后初始化 schema。
6. 配置 `DATABASE_URL` 和连接池变量。
7. 验证 `msh_session -> currentUser` 能支撑工作台和后台。

必须等 Agent2 定稿：

- `auth_identities`、`auth_email_tokens`、`auth_sessions` 结构。
- `profiles.id` 外键迁移方式。
- Supabase RLS/RPC 替代策略。
- 文件 metadata 是否增加 `storage_provider`、`bucket` 字段。
- 历史 Supabase 用户是否统一通过重置密码迁入。

## 7. CVM / PM2 / Next.js 环境

基础运行变量见 env 模板，重点：

- `NODE_ENV=production`
- `PORT=3000`
- `HOST=127.0.0.1`
- `PM2_APP_NAME=mshcode`
- `NEXT_PUBLIC_APP_URL=https://www.mshcode.com`
- `NEXT_PUBLIC_SITE_URL=https://www.mshcode.com`
- `PAYMENT_PROVIDER=mock`

PM2 建议：

```bash
cd /var/www/mshcode/app
pnpm install --frozen-lockfile
pnpm build
pm2 reload ecosystem.config.cjs --update-env
pm2 status
pm2 save
```

当前仓库的 `ecosystem.config.cjs` 已使用：

```text
pnpm start --hostname 127.0.0.1 --port 3000
```

如服务器内存较小：

- 保留 swap。
- 尽量使用 release 目录发布。
- 不在高峰期执行生产构建。

## 8. 部署顺序

### 8.1 准备云资源

1. 创建 SES sender domain。
2. 配置 DNS 并等待验证通过。
3. 创建 SES 发件地址和模板。
4. 创建 COS 私有 bucket。
5. 创建 CAM 最小权限账号或角色。
6. 创建 TencentDB PostgreSQL 实例，等待 Agent2 schema。
7. 准备服务器 `.env.production`。

### 8.2 本地验证

```bash
pnpm typecheck
pnpm test
pnpm build
```

如只改文档，可改跑：

```bash
git diff --check
```

### 8.3 发布

在服务器：

```bash
cd /var/www/mshcode/app
git fetch origin
git checkout <release-branch>
git pull --ff-only origin <release-branch>
pnpm install --frozen-lockfile
pnpm build
pm2 reload ecosystem.config.cjs --update-env
pm2 save
```

如果 `/var/www/mshcode/app` 不是 Git 仓库，改用 release 目录或 tar 包发布，不要在非 Git 目录执行 `git pull`。

### 8.4 基础 Smoke

```bash
curl -I https://www.mshcode.com/
curl -I https://www.mshcode.com/login
curl -I https://www.mshcode.com/register
curl -I https://www.mshcode.com/demands
curl -I https://www.mshcode.com/developers
curl -I https://www.mshcode.com/products
```

后台：

- 未登录访问 `/admin` 应跳转登录。
- 非管理员访问 `/admin/*` 应拒绝。
- 管理员访问 `/admin`、`/admin/users`、`/admin/demands`、`/admin/developers`、`/admin/products`、`/admin/orders`、`/admin/disputes`、`/admin/risk`、`/admin/audit` 不应 500 或空白。

## 9. 回滚

SES 失败：

1. 暂停自助注册或切回旧认证邮件链路。
2. 不显示误导性的“邮件已发送成功”。
3. 检查 sender domain、模板审核、发件地址、SES 错误码。

COS 失败：

1. 保留旧 `STORAGE_PROVIDER=supabase` 路径，切回上一部署。
2. 不删除 Supabase Storage bucket。
3. 对 COS 测试对象单独清理。

数据库失败：

1. 切回上一部署包。
2. 恢复 Supabase 相关环境变量。
3. 不执行破坏性迁移。
4. 用只读查询确认数据一致性。

应用失败：

```bash
pm2 logs mshcode --lines 100
pm2 reload ecosystem.config.cjs --update-env
```

使用 release 目录时保留至少两个版本：

```text
/var/www/mshcode/releases/{timestamp}
/var/www/mshcode/current -> releases/{timestamp}
```

## 10. 验收清单

邮件：

- 发信域名 verified。
- MX/SPF/DKIM/DMARC 均按 SES 要求配置。
- 验证和重置模板审核通过。
- QQ、163、企业邮箱均能收到验证和重置邮件。
- SES 控制台可查发送、失败、退信、投诉。
- 应用日志可关联 `RequestId` / `MessageId`。

COS：

- 私有 bucket 匿名访问失败。
- CAM 子账号只有最小权限。
- 订单附件上传成功。
- 订单参与方下载成功。
- 非参与方下载失败。
- 冻结订单上传失败。
- 争议证据下载有权限校验。

CVM/PM2：

- `.env.production` 不在 Git。
- 构建成功。
- PM2 在线，无持续重启。
- Nginx 无大量 5xx。
- 首页、登录、注册、公开列表可访问。

数据库：

- Agent2 schema 已定稿。
- 国内 Auth 登录态可进入工作台。
- 后台权限基于管理员角色，不依赖前端隐藏入口。
- 核心业务不再依赖浏览器直连数据库。

支付边界：

- `PAYMENT_PROVIDER=mock`。
- 微信支付变量为空。
- 页面不显示真实支付二维码。
- 不宣传资金托管、担保交易、自动分账。

## 11. 暂不执行事项

- 不删除 Supabase。
- 不修改生产 Nginx。
- 不修改生产 PM2 配置。
- 不创建真实云资源。
- 不提交任何真实密钥。
- 不接真实资金。

真实资金保持 blocked。
