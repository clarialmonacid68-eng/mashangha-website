# 腾讯云 SES 回调安全评估

日期：2026-07-13
分支：`codex/domestic-db-migration-tooling`

## 结论

不在当前代码中新增可写库的 SES callback endpoint。腾讯云 SES 公开事件文档说明回调以 HTTP/HTTPS POST 发送，并且 payload 可包含收件人邮箱、主题、退信原因、打开和点击行为；本次复核未找到可由应用验证的回调签名或回调密钥协议。

未经来源认证的公开 Webhook 不能用于写入退信黑名单、停止重发、修改账号状态或作为生产投递事实源。继续实现这类入口会增加伪造事件和个人数据日志泄露风险，不符合国内迁移的安全目标。

## 已确认

- `lib/auth/email.ts` 的腾讯云 SES 发送器已返回并安全记录 `recipientHash`、模板 ID、RequestId、MessageId 和错误码；不记录明文邮箱、链接、token 或 Secret。
- 腾讯云 SES 文档列出 `delivered`、`dropped`、`bounce`、`open`、`click`、`spamreport`、`unsubscribe`、`deferred` 等事件；同一邮件可产生多次事件回调。
- 回调地址由 SES 控制台配置；文档要求地址可被访问，并限制为 8080、8081 或 8082 端口。
- 当前生产 smoke 清单已加入“未确认可验证来源认证前，不启用写库 callback”的门禁。

## 继续条件

满足以下任一条件后，才可设计 callback 实现：

1. 腾讯云 SES 支持提供正式文档，说明可验证的请求签名、密钥、时间戳和重放防护协议。
2. 基础设施负责人提供并评审通过独立的来源认证层，例如专用网关、受控身份认证或可审计的网络策略，并明确失败关闭行为。

届时 callback 只持久化 hash 化收件人、白名单事件类型、时间戳、SES MessageId/RequestId、模板 ID、归类后的错误码和去重键；禁止持久化明文邮箱、主题、完整链接、token、用户代理和 Secret。实现前还需补一份独立设计、数据库迁移、幂等测试、重放测试及真实测试环境 smoke。

## 不属于本批次

- 不连接腾讯云 SES 控制台。
- 不创建 callback URL，不修改 DNS、CVM、Nginx 或 PM2。
- 不发送真实邮件，不写生产环境变量。
- 不接入真实支付。
