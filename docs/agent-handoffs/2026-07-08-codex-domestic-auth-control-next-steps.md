# Codex 总控：国内 Auth 迁移下一步

日期：2026-07-08
负责人：Codex / 总设计师线程
方向：

- 注册邮件和找回密码必须稳定。
- 不接真实资金，继续保持 `PAYMENT_PROVIDER=mock`。
- 后端逐步迁回国内。

## 当前判断

### Agent1：自建邮箱 Auth 代码

可以作为第一阶段代码基线继续推进。

已验收通过：

- 邮箱 + 密码注册/登录/验证/找回密码页面。
- `msh_session` cookie 方向。
- PBKDF2 password hash。
- token 原文只通过邮件发送，数据库只存 hash。
- 单元测试、typecheck、lint、build 已通过。

仍缺：

- repository 仍依赖 Supabase service client 写库。
- `msh_session -> currentUser` 还没有完全替代 `supabase.auth.getUser()`。
- 注册创建 identity/profile/role 还不是数据库事务函数。
- 重发验证、找回密码、重置密码后的 session 撤销需要与 Agent2 SQL 对齐。

### Agent2：国内 PostgreSQL / Auth 数据库

两份 Agent2 产物都保留：

- `2026-07-08-agent2-domestic-postgres-migration-v2.md` 是设计复核。
- `2026-07-08-agent2-domestic-auth-cutover-plan.md` 是更新的 cutover dry-run 草案。

当前结论：

- 主键原则固定：`auth_identities.id = profiles.id = 旧 auth.users.id`。
- 不迁 Supabase Auth 密码 hash；旧用户通过邮箱找回/重置进入国内 Auth。
- dry-run SQL 可以在克隆库演练，但不能直接跑生产。
- 正式迁移前必须完成 SES smoke，否则旧用户无法可靠重置密码。

新增 Codex 受控脚本：

- `scripts/run-domestic-auth-dry-run.mjs`

用途：

- 要求 `CLONE_DATABASE_URL`。
- 要求 `--confirm-non-production`。
- 拒绝看起来像 production/prod 的连接串。
- 依次执行前置检查、dry-run SQL、回滚后检查。

### Agent3：腾讯云 SES / 国内基础设施

当前是文档级方案通过，控制台和真实投递未完成。

必须完成：

- 腾讯云 SES 发信域名验证。
- 发件地址验证。
- 已审核模板。
- 服务器环境变量配置。
- QQ / 163 / 企业邮箱三类邮箱 smoke。

已知代码缺口：

- 当前 `lib/auth/email.ts` 首期只读取 `TENCENTCLOUD_SES_TEMPLATE_ID`。
- 如果后续用验证/重置两个模板，需要按邮件类型选择 `TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID` / `TENCENTCLOUD_SES_RESET_TEMPLATE_ID`。
- 暂无 SES RequestId / MessageId 结构化记录。

## 当前阻塞

本地空库结构演练已通过，详见：

- `docs/agent-handoffs/2026-07-08-codex-local-domestic-auth-dry-run.md`

当前仍缺少包含真实现有业务数据的非生产克隆数据库连接信息。

因此现在不能执行：

- 真实数据版 `domestic-auth-cutover-dry-run.sql`
- rollback 演练
- 正式生产迁移

## 下一步顺序

1. 准备非生产克隆库或本地还原库，必须包含现有业务数据。
2. 执行：

   ```bash
   CLONE_DATABASE_URL="postgres://..." \
     node scripts/run-domestic-auth-dry-run.mjs --confirm-non-production
   ```

3. 若 dry-run 通过，让 Agent1 改 repository：
   - 注册调用数据库事务函数创建 identity/profile/customer role。
   - token 创建前撤销旧 token 或事务内替换。
   - token 消费调用原子函数。
   - 重置密码后撤销旧 session。
4. 让 Agent3 完成 SES 真实 smoke。
5. Codex 再决定是否拆正式生产迁移脚本。

## 不允许做

- 不在生产库第一次运行 dry-run。
- 不把数据库连接串、邮箱授权码、腾讯云 Secret 写入聊天或仓库。
- 不开启真实微信/支付宝/银行卡支付。
- 不把 `PAYMENT_PROVIDER` 从 `mock` 改成真实渠道。
- 不删除 Supabase 依赖，直到国内 Auth、DB、邮件、核心流程 smoke 都闭环。
