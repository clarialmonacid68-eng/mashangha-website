# 腾讯云 SES 邮件稳定性 Smoke Checklist

日期：2026-07-08
用途：验收负责人在腾讯云 SES 与目标环境就绪后，按表执行真实邮箱 smoke。
边界：只用测试邮箱；不接真实支付；不把 Secret 写入本文件。

## 1. 控制台准备

| 步骤 | 操作 | 验收标准 | 记录 |
| --- | --- | --- | --- |
| 1 | 开通腾讯云 SES | SES 控制台可进入 |  |
| 2 | 创建 sender domain | 使用 `auth.mshcode.com` 或 `mail.mshcode.com` |  |
| 3 | 配置 DNS | MX/SPF/DKIM/DMARC 按控制台值添加 |  |
| 4 | 等待验证 | sender domain 状态为 verified |  |
| 5 | 创建发件地址 | `码上好 <noreply@...>` 状态可发送 |  |
| 6 | 创建认证模板 | 模板审核通过 |  |
| 7 | 配置事件通知 | 先确认 SES 可验证的回调认证方式；未确认前不得启用会写库或改变用户状态的 callback endpoint |  |
| 8 | 确认额度和频控 | 了解当前账号日额度、QPS、同邮箱频控 |  |

## 2. DNS 检查

| 项 | 命令示例 | 通过标准 | 结果 |
| --- | --- | --- | --- |
| MX | `dig MX auth.mshcode.com` | 返回 SES 要求的 MX |  |
| SPF | `dig TXT auth.mshcode.com` | TXT 含 SES SPF；无多条冲突 SPF |  |
| DKIM | `dig TXT <selector>._domainkey.auth.mshcode.com` | selector 记录和值匹配 |  |
| DMARC | `dig TXT _dmarc.auth.mshcode.com` | 首期有 `v=DMARC1; p=none` 或等价观察策略 |  |
| 发信域名 | SES 控制台 | verified |  |
| 发件地址 | SES 控制台 | verified / enabled |  |

## 3. 目标环境 env

只检查是否配置，不输出真实值。

| 变量 | 预期 | 检查结果 |
| --- | --- | --- |
| `AUTH_EMAIL_PROVIDER` | `tencent-ses` |  |
| `TENCENTCLOUD_SECRET_ID` | 已配置，不能出现在日志/聊天/仓库 |  |
| `TENCENTCLOUD_SECRET_KEY` | 已配置，不能出现在日志/聊天/仓库 |  |
| `TENCENTCLOUD_SES_ENDPOINT` | `ses.tencentcloudapi.com` |  |
| `TENCENTCLOUD_SES_REGION` | `ap-guangzhou` |  |
| `TENCENTCLOUD_SES_FROM_EMAIL` | 已验证发件地址 |  |
| `TENCENTCLOUD_SES_REPLY_TO` | 可收信地址 |  |
| `TENCENTCLOUD_SES_TEMPLATE_ID` | 已审核模板 ID |  |
| `NEXT_PUBLIC_SITE_URL` | `https://www.mshcode.com` 或目标测试域名 |  |
| `PAYMENT_PROVIDER` | `mock` |  |

## 4. 模板验收

### 邮箱验证

- 主题：`验证邮箱：请确认你的码上好账号`
- 变量：`title`、`action`、`link`
- 链接有效期文案：24 小时。
- 只有一个主按钮。
- 有备用裸链接。
- 无手机号、短信验证码、电话找回。
- 无营销文案、活动图、推广语。

### 找回密码

- 主题：`重置密码：请设置新的码上好账号密码`
- 变量：`title`、`action`、`link`
- 链接有效期文案：30 分钟。
- 只有一个主按钮。
- 有备用裸链接。
- 非本人操作提示可忽略。
- 无手机号、短信验证码、电话找回。

## 5. 测试邮箱

| 类型 | 测试邮箱 | 是否仅测试用途 | 负责人 |
| --- | --- | --- | --- |
| QQ |  |  |  |
| 163 |  |  |  |
| 企业邮箱 |  |  |  |

## 6. 注册验证 Smoke

| 邮箱类型 | 操作 | 预期页面 | 预期邮件 | 日志字段 | 结果 |
| --- | --- | --- | --- | --- | --- |
| QQ | `/register` 注册 | 跳 `/login?registered=1` | 5 分钟内收到验证邮件 | kind=verify, template_id, RequestId, MessageId |  |
| 163 | 同上 | 同上 | 同上 | 同上 |  |
| 企业邮箱 | 同上 | 同上 | 同上 | 同上 |  |

记录：

- 发起时间：
- 收到时间：
- 延迟秒数：
- 是否垃圾箱：
- SPF：
- DKIM：
- DMARC：
- SES 状态：
- 应用日志 request id：

## 7. 重发验证 Smoke

| 邮箱类型 | 操作 | 预期页面 | 预期邮件 | 旧链接表现 | 结果 |
| --- | --- | --- | --- | --- | --- |
| QQ | 登录页点击重新发送验证邮件 | 显示重发成功提示 | 收到新验证邮件 | 旧链接不可重复消费或已失效 |  |
| 163 | 同上 | 同上 | 同上 | 同上 |  |
| 企业邮箱 | 同上 | 同上 | 同上 | 同上 |  |

注意：

- 连续点击应触发冷却或限流，不应无限发信。
- 如果旧 token 仍可用，记录为 Agent1 阻断或高风险项。

## 8. 找回密码 Smoke

| 邮箱类型 | 操作 | 预期页面 | 预期邮件 | 重置后 | 结果 |
| --- | --- | --- | --- | --- | --- |
| QQ | `/forgot-password` 提交邮箱 | 显示统一提示 | 收到重置邮件 | 设置新密码后跳 `/login?reset=success` |  |
| 163 | 同上 | 同上 | 同上 | 同上 |  |
| 企业邮箱 | 同上 | 同上 | 同上 | 同上 |  |

补充检查：

- 用旧密码登录应失败。
- 用新密码登录应成功。
- 已消费重置链接再次打开应失败。
- 过期链接应失败。

## 9. Token 边界

| 场景 | 操作 | 预期 | 结果 |
| --- | --- | --- | --- |
| 验证链接重复点击 | 第一次验证成功后再次点击同一链接 | 显示失效或已处理，不创建异常状态 |  |
| 重置链接重复使用 | 修改密码成功后再次提交同一 token | 显示链接失效 |  |
| 过期验证链接 | 使用超过 24 小时验证 token | 显示链接失效并提示重发 |  |
| 过期重置链接 | 使用超过 30 分钟重置 token | 显示链接失效并提示重新发起 |  |
| 新 token 覆盖旧 token | 重发后点击旧邮件链接 | 旧链接失效，新链接有效 |  |

## 10. SES 控制台和日志核对

每个 case 至少记录：

- 邮箱类型。
- 操作类型。
- 应用 request id。
- 收件邮箱 hash。
- template id。
- SES RequestId。
- SES MessageId。
- SES event：delivered / bounce / spamreport / deferred / dropped。
- SES error code。
- bounce reason。
- 用户端表现。

### 回调安全门禁

- 腾讯云 SES 事件文档中的 payload 可能包含明文收件邮箱、主题、退信原因和打开/点击行为；应用日志和数据库不得原样持久化这些字段。
- 截至本清单更新时，公开 SES 回调文档说明 HTTP/HTTPS POST 和事件字段，但未提供可供本项目验证的回调签名算法或回调密钥协议。不得仅依赖可猜测的路径、`X-Tencentcloudses-Cb-*` payload 字段或收件人可见的邮件头作为来源认证。
- 在腾讯云支持确认可验证签名、或基础设施提供经评审的来源认证方案前，callback 不得写入黑名单、禁用账号、改变邮件重发策略或返回会掩盖鉴权失败的 200。
- 当前应用以 `sendAuthEmail()` 的安全结构化发送结果和 SES 控制台记录完成发送侧审计；真实投递、退信和投诉事件可在 smoke 表中人工记录，但不能宣告 callback 自动闭环已完成。

如果当前代码没有 RequestId/MessageId 日志：

- 从腾讯云控制台按时间、收件邮箱、模板查询。
- 同时记录“代码缺少 RequestId/MessageId 日志”为待补项。

## 11. 失败分流

| 现象 | 优先判断 | 处理 |
| --- | --- | --- |
| API 直接失败 | 模板、发件地址、密钥、频控 | 看 error code：InvalidTemplateID、NotAuthenticatedSender、FrequencyLimit、RequestLimitExceeded |
| 控制台没有记录 | 应用未调用 SES 或 env 未生效 | 检查 `AUTH_EMAIL_PROVIDER`、PM2 env、应用日志 |
| SES delivered 但用户未收到 | 垃圾箱、服务商拦截、内容问题 | 查邮件头、垃圾箱、模板内容和域名声誉 |
| bounce | 地址错误或服务商拒收 | 看 `reason`、`bounceType`，硬退信邮箱停止重试 |
| spamreport | 用户投诉 | 该邮箱停止重发，检查模板是否像营销邮件 |
| deferred | 收件服务商延迟 | 等待重试，记录延迟时间 |
| TemporaryBlocked | 服务商限流 | 暂停该邮箱服务商测试 10 分钟以上，降低频率 |

## 12. 通过标准

可以判定 SES smoke 通过：

- QQ、163、企业邮箱三类邮箱注册验证均成功。
- 三类邮箱重发验证均成功，旧 token 不可重复消费。
- 三类邮箱找回密码均成功，旧密码失效，新密码可登录。
- 邮件头 SPF/DKIM/DMARC 符合预期。
- 无未解释 bounce、spamreport、持续 deferred。
- 失败 case 有明确 error code 或控制台证据。
- 仓库、聊天、日志中没有真实密钥。
- `PAYMENT_PROVIDER=mock`。

不能通过：

- 任一邮箱类型完全收不到验证或重置邮件且无解释。
- 模板未审核仍尝试生产 smoke。
- 真实 Secret 出现在仓库、聊天或截图中。
- 旧 token 可重复消费并改变状态。
- 找回密码后旧 session/旧密码仍可用，且 Agent1 未记录为已知阻断。
