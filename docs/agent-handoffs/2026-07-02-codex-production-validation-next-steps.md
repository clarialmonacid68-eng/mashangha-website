# Codex 生产验证下一步执行单

日期：2026-07-02  
分支：`codex/boundary-merge-smoke`  
负责人：Codex  
范围：生产 Auth/SMTP、腾讯云部署只读核查、核心流程复跑准备。

## 当前状态

- 本地代码修复已提交：`145a09f fix(auth): preserve login target and add workspace sign out`
- 已修复：
  - 登录成功后保留安全的 `next` 回跳。
  - 工作台侧边栏提供显式“退出登录”。
  - 数字员工页面 CTA 改为 `/login?next=...`，未登录时不丢目标页面。
- 已验证：
  - `pnpm lint`
  - `pnpm typecheck`
  - `pnpm test`
  - `pnpm build`
  - 单条 E2E：`digital employees page preselects the digital employee demand type`
- 未推送：
  - `git push` 已尝试，GitHub SSH 返回 `Permission denied (publickey)`。
  - 需要用户修复本机 GitHub SSH key 或改用 HTTPS/GitHub App 推送。

## P0：先修通生产登录链路

目标：明确生产站点为什么注册邮箱仍有确认/超时问题，并让测试账号能够稳定登录。

负责人：用户 + Codex 辅助判断  
参考文件：`docs/agent-handoffs/2026-07-02-agent2-supabase-auth-checklist.md`

执行项：

1. 打开 Supabase Dashboard，进入 `mshcode-production`，确认 Project ref 为 `lvinajipyscukaemiwys`。
2. 检查 Authentication -> Providers -> Email：
   - Email provider 是否启用。
   - Email confirmation 是开启还是关闭。
   - Secure email change / double confirmation 状态。
3. 检查 Authentication -> URL Configuration：
   - Site URL 必须是 `https://www.mshcode.com`。
   - Redirect URLs 必须包含：
     - `https://www.mshcode.com`
     - `https://www.mshcode.com/auth/callback`
4. 检查 SMTP：
   - Custom SMTP 是否启用。
   - Sender email 是否是当前要使用的企业邮箱。
   - SMTP host、port、auth secret 是否已配置。
   - 不截图或发送 SMTP 密码明文。
5. 检查 Auth Logs 最近 24 小时是否有 `/auth/v1/signup` 的 504：
   - 记录 request_id / trace_id。
   - 判断原因是 SMTP timeout、DB timeout、Auth hook timeout、rate limit 还是 gateway timeout。

通过标准：

- 能说明当前注册路径到底是“邮箱确认关闭，可直接登录”还是“邮箱确认开启，必须收到邮件”。
- 生产测试账号可以稳定登录 `/workspace/settings`，不会回到 `/login`。
- 若继续启用邮箱确认，确认邮件必须能送达并回跳 `https://www.mshcode.com/auth/callback`。

停止条件：

- 如果 Auth Logs 显示 signup 504 与 SMTP timeout 相关，先不要继续生产流程烟测，优先修 SMTP。
- 如果 Site URL 或 Redirect URLs 不对，先修配置再创建新测试账号。

## P1：腾讯云服务器只读核查

目标：确认公网域名实际服务在腾讯云上运行，并且生产环境变量、Nginx、PM2 没有明显错配。

负责人：有服务器 SSH 权限的人执行，Codex 负责判读  
参考文件：`docs/agent-handoffs/2026-07-02-agent2-server-readonly-command-pack.md`

执行项：

1. 登录腾讯云服务器 `82.157.139.80`。
2. 执行只读系统状态命令：hostname、date、df、free、uptime。
3. 检查 PM2 或实际 Node/Next 进程。
4. 检查 Nginx 是否 active，80/443/3000 端口监听是否符合预期。
5. 执行 HTTP HEAD 检查：
   - `http://127.0.0.1:3000/`
   - `https://www.mshcode.com/`
   - `http://www.mshcode.com/`
   - `https://www.mshcode.com/sitemap.xml`
   - `https://www.mshcode.com/robots.txt`
6. 脱敏检查环境变量：
   - `NEXT_PUBLIC_APP_URL=https://www.mshcode.com`
   - `NEXT_PUBLIC_SUPABASE_URL=https://lvinajipyscukaemiwys.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` 存在。
   - `SUPABASE_SERVICE_ROLE_KEY` 存在。
   - `PAYMENT_PROVIDER=mock`
   - `ORDER_FILE_MAX_BYTES` 存在，建议 `52428800`。

通过标准：

- Nginx active。
- 443 正常服务 `https://www.mshcode.com`。
- Next 只在本机端口监听，不裸露 3000 到公网。
- 生产环境变量指向生产域名和生产 Supabase 项目。

停止条件：

- 如果 `NEXT_PUBLIC_APP_URL`、Supabase URL 或 service role 缺失/错配，先修部署配置，不继续业务烟测。

## P1：生产数据库只读核查

目标：确认商品市场和数字员工相关生产结构仍存在且权限正确。

负责人：有 Supabase SQL Editor 权限的人执行，Codex 负责判读  
参考文件：`docs/agent-handoffs/2026-07-02-agent3-production-sql-readonly-pack.md`

执行项：

1. 只执行文档中的 `select` 查询。
2. 不执行 DDL/DML。
3. 重点确认：
   - 产品市场表、enum、RPC 存在。
   - `demands_project_type_known` 包含 `digital_employee`。
   - 产品相关表 RLS 开启。
   - 商品市场 policy 与 RPC execute 权限符合预期。

通过标准：

- 汇总查询里的核心 `*_ok` 字段为 `true`。
- 如果公开商品数为 0，不作为阻断。

停止条件：

- 如果表/RPC/policy 不存在或权限不对，停止后台动作和商品购买烟测，先修生产库。

## P2：核心流程复跑

目标：在 Auth 和环境核查通过后，复跑客户、开发者、管理员三角色核心链路。

负责人：Agent 1 + Agent 3  
参考文件：

- `docs/agent-handoffs/2026-07-02-agent1-rerun-checklist.md`
- `docs/agent-handoffs/2026-07-02-agent3-admin-rerun-checklist.md`

复跑顺序：

1. 客户登录。
2. 数字员工需求创建。
3. 普通需求创建。
4. 管理员审核需求。
5. 开发者报价。
6. 客户选标生成订单。
7. 模拟付款。
8. 开发者交付。
9. 客户验收、模拟结算、评价。
10. 后台审计日志与治理动作抽查。

通过标准：

- 三角色账号均可登录。
- 数字员工需求能创建并出现在客户需求列表。
- 普通需求能被审核、报价、选标并生成订单。
- mock 支付、交付、验收、模拟结算可完成。
- 后台动作产生对应 `audit_logs`。

停止条件：

- 不要继续创建大量测试账号。
- 不要对真实用户/真实订单/真实商品执行审核、封禁、冻结等操作。
- 若任一角色登录失败，回到 P0。

## 给三个 agent 的下一步口径

### Agent 1

等待 P0 Auth 登录链路确认后，按复跑清单执行客户/开发者核心流程。不要再自行创建新账号撞注册链路。

### Agent 2

等待服务器 SSH 输出和 Supabase Auth 截图/文字回填后，负责判断部署配置是否阻断生产 smoke。

### Agent 3

等待生产只读 SQL 输出和测试数据确认后，负责判断后台动作、审计日志与商品市场权限是否满足复跑条件。

## 当前阻断

1. GitHub 推送阻断：本机 SSH key 未被 GitHub 接受。
2. 生产 Auth/SMTP 阻断：尚未确认 Email confirmation、Site URL、Redirect URLs、SMTP 与 signup 504 根因。
3. 生产账号阻断：尚未确认客户、开发者、管理员测试账号均可稳定登录。
