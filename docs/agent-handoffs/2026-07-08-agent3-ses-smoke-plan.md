# Agent3 SES 邮件稳定性准备报告

日期：2026-07-08
执行人：Agent3 后台管理员
环境：本地仓库复核；未连接腾讯云账号；未发送真实邮件
范围：腾讯云 SES 发信域名、模板、DNS、事件通知、真实邮箱 smoke 准备

## 结论

- 通过：可以开始准备腾讯云 SES 控制台资源和 DNS 记录，目标是让注册验证邮件、重发验证邮件、找回密码邮件稳定送达 QQ、163、企业邮箱。
- 阻断：当前不能立刻开始真实 smoke。需要先完成 SES 发信域名验证、发件地址验证、模板审核、生产 env 配置，并等待 Agent1 国内 Auth 第一阶段部署到可测试环境。
- 非阻断风险：`lib/auth/email.ts` 当前只读取 `TENCENTCLOUD_SES_TEMPLATE_ID`，未按验证/重置分别读取 `TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID` 和 `TENCENTCLOUD_SES_RESET_TEMPLATE_ID`；也未把 SES `RequestId`、`MessageId` 写入业务日志。
- 支付边界：本任务不涉及支付，继续保持 `PAYMENT_PROVIDER=mock`。

## 已阅读

- `docs/agent-handoffs/2026-07-08-agent3-domestic-infra-cos-ses-v2.md`
- `docs/deployment/tencent-cloud-domestic-infra-runbook.md`
- `docs/deployment/generated/tencent-cloud-domestic-env.example`
- `docs/agent-handoffs/2026-07-08-agent2-domestic-postgres-migration-v2.md`
- `lib/auth/email.ts`
- `app/(auth)/actions.ts`
- `app/(auth)/register/page.tsx`
- `app/(auth)/login/page.tsx`
- `app/(auth)/forgot-password/page.tsx`
- `app/(auth)/reset-password/page.tsx`
- `app/(auth)/verify/page.tsx`

参考：

- 腾讯云 SES `SendEmail` API：https://cloud.tencent.com/document/product/1288/51034
- 腾讯云 SES 发信域名配置：https://www.tencentcloud.com/document/product/1084/48862
- 腾讯云 SES 事件通知：https://www.tencentcloud.com/document/product/1084/39492
- Supabase Auth SMTP：https://supabase.com/docs/guides/auth/auth-smtp

## 当前代码衔接结论

已具备：

- 注册成功后跳转 `/login?email=...&registered=1`。
- 登录页提供“重新发送验证邮件”入口。
- 找回密码页提交邮箱后显示统一提示，不泄露邮箱是否存在。
- 验证成功后跳转 `/login?verified=1`。
- 重置密码成功后跳转 `/login?reset=success`。
- 邮件内容变量已有 `title`、`action`、`link`。
- 邮件有效期文案已区分：验证 24 小时、重置 30 分钟。
- `AUTH_EMAIL_PROVIDER=smtp` 当前明确 blocked，生产应使用 `tencent-ses`。

阻碍真实 smoke 的代码/环境点：

- SES 成功响应中的 `RequestId`、`MessageId` 当前没有被返回或持久化；失败排查会依赖 PM2 日志和腾讯云控制台，定位粒度不足。
- 当前代码只读取 `TENCENTCLOUD_SES_TEMPLATE_ID`；如果控制台创建两个模板，代码不会自动选择验证/重置模板。
- 如果不配置 `TENCENTCLOUD_SES_TEMPLATE_ID`，代码会走 `Simple` HTML/Text；腾讯云文档提示默认仅支持模板发送，生产 smoke 必须使用已审核模板。
- SES 事件通知 callback endpoint 当前未看到实现；可以先准备控制台配置方案，但不能把事件闭环标为已完成。
- Agent2 指出国内 Auth 仍需完成 `msh_session -> currentUser`、token 原子消费、重置后撤销旧 session 等代码闭环；SES smoke 可测邮件送达，但不能代表完整登录工作台闭环完成。

## SES 控制台配置步骤

1. 开通腾讯云邮件推送 SES。
2. 选择国内站 SES，确认 API endpoint/region 与代码一致：
   - `TENCENTCLOUD_SES_ENDPOINT=ses.tencentcloudapi.com`
   - `TENCENTCLOUD_SES_REGION=ap-guangzhou`
3. 创建独立认证邮件发信域名，推荐：
   - `auth.mshcode.com`
   - 或 `mail.mshcode.com`
4. 不使用企业邮箱主域作为 sender domain，避免 MX/SPF/DKIM/DMARC 冲突。
5. 按 SES 控制台生成值添加 DNS 记录。
6. 等待发信域名状态变为 verified。
7. 创建发件地址：
   - `码上好 <noreply@auth.mshcode.com>`
   - 或 `码上好 <noreply@mail.mshcode.com>`
8. 验证发件地址，确保 sender 状态可发送。
9. 创建模板：
   - 首期最小路径：一个通用认证模板，填入 `TENCENTCLOUD_SES_TEMPLATE_ID`。
   - 后续增强：验证模板和重置模板拆分，等 Agent1 代码按 `kind` 读取对应 env。
10. 配置事件通知：
    - 先记录计划 callback URL，不立即启用到未实现接口。
    - 待 Agent1/Codex 提供 endpoint 后启用 delivered、bounce、spamreport、deferred、dropped。

## DNS 检查清单

| 项 | 检查方式 | 通过标准 | 失败处理 |
| --- | --- | --- | --- |
| MX | SES 控制台显示域名 verified；DNS 查询返回 SES 要求的 MX | 控制台 verified，MX 值完全匹配 | 等待 DNS 生效；检查主机记录是否填错子域 |
| SPF | DNS TXT 查询发信域名 | TXT 包含 SES 控制台要求的 SPF 值；不要和企业邮箱 SPF 互相覆盖 | 合并为单条 SPF；不要创建多条互相冲突的 SPF |
| DKIM | DNS TXT/CNAME 查询控制台给出的 selector | selector 记录存在且值完全匹配 | 检查 `_domainkey` 层级、引号、复制换行 |
| DMARC | 查询 `_dmarc.<发信域名>` TXT | 首期建议 `v=DMARC1; p=none; rua=...`，后续再提升策略 | 缺失时补；不要首期直接 `p=reject` |
| From 对齐 | 收到邮件后看邮件头 | From 域名与发信域名一致或同组织域对齐 | 调整 From 地址和 HeaderFrom |
| 邮件头认证 | QQ/163/企业邮箱查看原文 | SPF/DKIM/DMARC 至少按预期 pass | 回查 SES 域名验证和 DNS |

本地只读验证命令示例，不在本任务执行：

```bash
dig MX auth.mshcode.com
dig TXT auth.mshcode.com
dig TXT _dmarc.auth.mshcode.com
dig TXT <selector>._domainkey.auth.mshcode.com
```

## 模板内容建议

### 通用模板变量

当前代码发送：

```json
{
  "title": "验证邮箱账号 或 重置密码",
  "action": "完成邮箱验证 或 重置密码",
  "link": "https://www.mshcode.com/verify?token=..."
}
```

首期通用模板应只依赖这三个变量。

### 邮箱验证模板

主题：

```text
验证邮箱：请确认你的码上好账号
```

正文建议：

```text
你正在注册码上好账号。

请点击下方按钮完成邮箱验证。验证后即可使用邮箱和密码登录。

按钮文案：完成邮箱验证
备用链接：{{link}}

该验证链接 24 小时内有效。如果不是你本人操作，可以忽略这封邮件。
```

### 找回密码模板

主题：

```text
重置密码：请设置新的码上好账号密码
```

正文建议：

```text
你正在通过绑定邮箱找回码上好账号。

请点击下方按钮设置新密码。

按钮文案：重置密码
备用链接：{{link}}

该重置链接 30 分钟内有效。如果不是你本人操作，可以忽略这封邮件。
```

模板禁止：

- 不放营销文案。
- 不写手机号、短信验证码、电话找回。
- 不包含用户昵称、需求标题、订单内容等用户输入。
- 不放多个按钮或多条外链。
- 不放大图、推广语、活动文案。

## 真实邮箱 Smoke 表格

执行前准备三类测试邮箱：

- QQ 邮箱：`<test-qq>@qq.com`
- 163 邮箱：`<test-163>@163.com`
- 企业邮箱：`<test-enterprise>@<company-domain>`

| 邮箱类型 | 注册验证 | 重发验证 | 找回密码 | Token 过期/重复点击 | 垃圾箱/拒收/延迟记录 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| QQ | 注册后 5 分钟内收到；点击跳 `/login?verified=1` | 登录页点击重发，收到新邮件；旧链接应失效或不可重复消费 | 收到重置邮件；设置新密码后跳 `/login?reset=success` | 已消费链接再次点击显示失效；过期链接显示失效 | 记录是否进垃圾箱、是否延迟、邮件头认证结果 | 待测 |
| 163 | 同上 | 同上 | 同上 | 同上 | 同上 | 待测 |
| 企业邮箱 | 同上 | 同上 | 同上 | 同上 | 同上 | 待测 |

每封邮件记录：

- 收件邮箱类型。
- 操作类型：register、resend_verify、reset_password。
- 发起时间。
- 收到时间。
- 延迟秒数。
- 是否进垃圾箱。
- 邮件头 SPF/DKIM/DMARC。
- 页面跳转结果。
- 应用日志 request id。
- SES `RequestId` / `MessageId`。
- SES 事件：delivered、bounce、spamreport、deferred、dropped。

## 排查字段

应用日志应至少能看到：

- `kind`：verify / reset。
- `to_hash`：收件邮箱 hash，不写明文邮箱。
- `provider`：tencent-ses。
- `template_id`。
- `request_id`：应用请求 id。
- `ses_request_id`：腾讯云 API RequestId。
- `ses_message_id`：腾讯云 MessageId。
- `error_code`。
- `elapsed_ms`。

腾讯云 SES 控制台 / 事件通知应核对：

- `RequestId`
- `MessageId`
- `templateId`
- `event`
- `email`
- `reason`
- `bounceType`
- `from`
- `fromDomain`
- `timestamp`
- `sentTimestamp`

当前代码差距：

- `sendTencentSesEmail()` 已解析腾讯云响应，但没有把 `Response.RequestId` / `Response.MessageId` 暴露给调用方。
- `to` 在 `console` provider 下会明文输出，仅限本地开发；生产应避免明文邮箱日志。

## 失败分流

| 失败类型 | 典型现象 | 检查字段 | 处理 |
| --- | --- | --- | --- |
| DNS 未生效 | SES sender domain 未 verified；邮件无法发送 | 控制台域名状态、MX/SPF/DKIM/DMARC 查询 | 等待 5 分钟到 2 小时；检查记录名和值 |
| 模板未审核 | API 报 `InvalidTemplateID` 或模板不可用 | `template_id`、SES 错误码 | 等模板审核；首期不要走 Simple 兜底 |
| 发件地址未验证 | API 报 `NotAuthenticatedSender` | `FromEmailAddress`、sender 状态 | 验证发件地址；确保 From 与域名一致 |
| 邮箱服务商拒收 | SES 事件 `bounce`、`RejectedByRecipients`、`TemporaryBlocked` | `event`、`reason`、`bounceType` | 记录服务商；降低频率；必要时提交腾讯云工单 |
| 频率限制 | API 报 `FrequencyLimit`、`RequestLimitExceeded` 或同邮箱短时间多次失败 | error code、同邮箱/同 IP 次数 | 启用重发冷却和每日上限；间隔重试 |
| 用户邮箱填错 | `ReceiverEmailInvalid`、hard bounce、用户收不到 | 收件邮箱 hash、bounce reason | UI 提示检查邮箱；硬退信进临时黑名单 |
| 链接失效 | 页面提示 token invalid/expired | token purpose、expires_at、consumed_at | 让用户重新发起；检查旧 token 是否正确失效 |
| 进垃圾箱 | SES delivered，但用户收件箱无邮件 | 邮件头认证、垃圾箱截图、内容 | 精简模板；确认 SPF/DKIM/DMARC；降低链接和图片数量 |

## 和 Agent1 的衔接

现在可以先准备：

- SES 发信域名。
- DNS 记录。
- 发件地址。
- 通用认证模板。
- `TENCENTCLOUD_SES_TEMPLATE_ID`。
- `TENCENTCLOUD_SES_FROM_EMAIL`。
- `TENCENTCLOUD_SES_REPLY_TO`。
- 测试邮箱清单。
- Smoke 记录表。

需要等 Agent1/Codex 完成：

- 生产或 staging 部署国内 Auth 第一阶段。
- `AUTH_EMAIL_PROVIDER=tencent-ses` 在目标环境生效。
- `TENCENTCLOUD_SECRET_ID` / `TENCENTCLOUD_SECRET_KEY` 只写服务器环境。
- 如果要双模板：代码按 `kind` 选择 `TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID` / `TENCENTCLOUD_SES_RESET_TEMPLATE_ID`。
- 如果要完整排查：代码返回并记录 SES `RequestId` / `MessageId`。
- 如果要事件闭环：实现 SES callback endpoint，并校验 callback secret。
- Token 过期、重复点击、重发旧 token 失效逻辑通过 Agent1 单测或集成测试。

## 可以开始真实 smoke 的前置条件

- 腾讯云 SES 服务已开通。
- 发信域名 verified。
- MX/SPF/DKIM/DMARC 已按控制台配置并可查询。
- 发件地址 verified。
- 模板审核通过。
- 目标环境部署了 Agent1 国内 Auth 第一阶段。
- 目标环境 env 已配置：
  - `AUTH_EMAIL_PROVIDER=tencent-ses`
  - `TENCENTCLOUD_SECRET_ID`
  - `TENCENTCLOUD_SECRET_KEY`
  - `TENCENTCLOUD_SES_ENDPOINT`
  - `TENCENTCLOUD_SES_REGION`
  - `TENCENTCLOUD_SES_FROM_EMAIL`
  - `TENCENTCLOUD_SES_REPLY_TO`
  - `TENCENTCLOUD_SES_TEMPLATE_ID`
  - `NEXT_PUBLIC_SITE_URL`
- 测试邮箱由验收负责人确认，且只用于测试。
- PM2/Nginx 日志可查。
- 真实支付保持 `PAYMENT_PROVIDER=mock`。

## 不能开始的阻断条件

- 发信域名未 verified。
- 发件地址未 verified。
- 模板未审核或 template id 未填。
- 生产 Secret 被要求发到聊天窗口或写入仓库。
- 目标环境仍是 `AUTH_EMAIL_PROVIDER=console` 或 `smtp`。
- Agent1 Auth 页面/动作尚未部署到目标环境。
- 注册、验证、重发、找回密码任一页面 500 或空白。
- 无法查看 PM2/Nginx/应用日志。
- 测试邮箱未确认，或会误触达真实用户。
- 任何真实支付配置被启用。

## 给 Codex / 总设计师的验收建议

1. 先验收控制台准备：发信域名、发件地址、模板、DNS 四件套都完成。
2. 再验收环境准备：env 只在服务器配置，仓库无密钥。
3. 再验收 Agent1 代码：邮件 provider、token、页面跳转、重发、重置闭环可用。
4. 最后执行真实邮箱 smoke：QQ、163、企业邮箱三类全部通过后，再放开用户注册。
