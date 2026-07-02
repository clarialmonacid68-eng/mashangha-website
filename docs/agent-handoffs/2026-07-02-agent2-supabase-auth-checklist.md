# Agent 2 Supabase Auth 配置核验清单

日期：2026-07-02  
用途：给有 Supabase `mshcode-production` 项目权限的用户/管理员执行，并把截图或文字结果回填给验收负责人。  
目标项目：`mshcode-production`  
Project ref：`lvinajipyscukaemiwys`  
边界：只读核查；不要修改 Auth 配置；不要导出或发送 API key、JWT、SMTP 密码、用户敏感数据。

## 1. 进入正确项目

1. 打开 Supabase Dashboard。
2. 进入 Organization：`mshcode`。
3. 进入 Project：`mshcode-production`。
4. 确认 Project ref 是：`lvinajipyscukaemiwys`。

回填：

```md
- Organization：
- Project：
- Project ref：
- 检查截图文件名：
```

## 2. Email Confirmation 状态

位置：

- Dashboard -> Authentication -> Providers -> Email

检查项：

- Email provider 是否启用。
- Confirm email / Email confirmations 当前是开启还是关闭。
- Secure email change / double confirmation 当前状态。

回填：

```md
## Email Confirmation

- Email provider enabled：是 / 否
- Email confirmation enabled：开启 / 关闭
- Secure email change / double confirmation：开启 / 关闭 / 未看到
- 备注：
- 截图文件名：
```

判定说明：

- 如果 Email confirmation 关闭，邮箱密码注册可能直接创建可登录 session，符合当前代码注释中“邮箱确认关闭时可立即进入工作台”的路径。
- 如果 Email confirmation 开启，必须确认邮件模板、SMTP 和 Redirect URL 都正确，否则注册确认链路可能失败。

## 3. SMTP 当前状态

位置：

- Dashboard -> Project Settings -> Authentication
- 或 Dashboard -> Authentication -> SMTP Settings / Email Templates 相关页面

检查项：

- Custom SMTP 是否启用。
- Sender email / Sender name 是否配置。
- SMTP host / port 是否配置。
- SMTP password 或 token 不要截图明文；如页面显示 secret，请截图前打码。
- 最近是否有发送失败、配额、退信、认证错误提示。

回填：

```md
## SMTP

- Custom SMTP enabled：是 / 否
- Sender email：
- Sender name：
- SMTP host：已配置 / 未配置
- SMTP port：
- SMTP auth secret：已配置 / 未配置 / 页面不可见
- 最近发送错误：无 / 有，摘要：
- 截图文件名：
```

判定说明：

- 当前生产配置核查不把 SMTP 作为核心登录页面 200 的阻断项。
- 如果 Email confirmation、邮箱变更、找回密码或 magic link 需要对外开放，SMTP 必须完成送达率 smoke。

## 4. Site URL

位置：

- Dashboard -> Authentication -> URL Configuration

预期：

```text
https://www.mshcode.com
```

回填：

```md
## Site URL

- 当前 Site URL：
- 是否等于 https://www.mshcode.com：是 / 否
- 截图文件名：
```

判定说明：

- 若 Site URL 仍为 localhost、IP 地址、旧 Vercel 域名或其他域名，生产邮件确认和 OAuth/OTP 回跳可能错误。

## 5. Redirect URLs

位置：

- Dashboard -> Authentication -> URL Configuration
- Redirect URLs / Additional Redirect URLs

必须包含：

```text
https://www.mshcode.com
https://www.mshcode.com/auth/callback
```

建议同时确认是否存在旧地址：

- `http://localhost:3000`
- `http://127.0.0.1:3000`
- `http://82.157.139.80`
- 旧 Vercel 域名

回填：

```md
## Redirect URLs

- 是否包含 https://www.mshcode.com：是 / 否
- 是否包含 https://www.mshcode.com/auth/callback：是 / 否
- 是否存在 localhost / 127.0.0.1：是 / 否，说明：
- 是否存在 http://82.157.139.80：是 / 否
- 是否存在旧 Vercel 域名：是 / 否，说明：
- 截图文件名：
```

判定说明：

- 生产必须包含 `https://www.mshcode.com/auth/callback`，因为当前注册和邮箱绑定代码会使用 `/auth/callback`。
- 旧 localhost 地址可保留用于本地开发，但需要确认不会被设置成 Site URL。
- IP 地址阶段配置不适合作为当前生产回跳目标。

## 6. 最近 signup 504 日志排查

目标：

- 确认最近 signup 504 是否能在 Auth logs 中看到原因。
- 只记录错误类型和请求 ID，不导出用户邮箱、手机号、access token、refresh token、JWT 或完整请求体。

位置：

- Dashboard -> Logs -> Auth Logs
- 或 Dashboard -> Logs Explorer，选择 auth 相关服务。

建议筛选：

```text
timestamp: 最近 24 小时或事故发生时间窗口
status: 504
path / route: signup 或 /auth/v1/signup
level: error
```

需要查看：

- 是否存在 `/auth/v1/signup` 的 504。
- 对应 request_id / trace_id。
- 错误摘要，例如 upstream timeout、database timeout、SMTP timeout、hook timeout、rate limit、edge/gateway timeout。
- 是否伴随 SMTP、Database、Auth hook、Network 相关错误。

回填：

```md
## Signup 504 Auth Logs

- 检查时间窗口：
- 是否找到 signup 504：是 / 否
- 发生次数：
- 最近一次时间：
- request_id / trace_id：
- 错误摘要：
- 疑似原因分类：
  - Auth service timeout / Database timeout / SMTP timeout / Auth hook timeout / Rate limit / Network or gateway / 未能判断
- 是否出现用户敏感信息：是 / 否；如是，回填版本是否已打码：是 / 否
- 截图文件名：
```

判定说明：

- 如果 504 原因指向 SMTP timeout，而 Email confirmation 或邮件 OTP 正在启用，则 SMTP 是认证链路阻断风险。
- 如果 504 原因指向数据库或 Auth service timeout，需要继续查 Supabase status、项目 region、DB 连接压力与 Auth logs。
- 如果 Auth logs 没有 504，但浏览器/应用侧有 504，需要继续查 Nginx、Next.js 服务日志和浏览器 Network 详情。

## 7. 最终回填模板

```md
# Supabase Auth 配置核验回填

执行时间：
执行人：
Project：
Project ref：

## Email Confirmation
- Email provider enabled：
- Email confirmation enabled：
- Secure email change / double confirmation：
- 证据截图：

## SMTP
- Custom SMTP enabled：
- Sender email：
- Sender name：
- SMTP host：
- SMTP port：
- Secret 是否已配置：
- 最近发送错误：
- 证据截图：

## Site URL
- 当前值：
- 是否通过：
- 证据截图：

## Redirect URLs
- 包含 https://www.mshcode.com：
- 包含 https://www.mshcode.com/auth/callback：
- 旧地址备注：
- 是否通过：
- 证据截图：

## Signup 504 Logs
- 时间窗口：
- 是否找到：
- request_id / trace_id：
- 错误摘要：
- 疑似原因：
- 证据截图：

## 结论
- 阻断项：
- 非阻断风险：
- 建议下一步：
```
