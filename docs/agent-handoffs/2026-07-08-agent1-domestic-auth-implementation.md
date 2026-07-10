# Agent 1 国内 Auth 第一阶段实现报告

日期：2026-07-08
执行人：Agent 1 工程师一号
环境：本地开发环境 `/Users/yangchao/Desktop/mahcod-website`

## 结论
- 已完成：国内 Auth 第一阶段最小代码闭环，`msh_session` 可通过新 helper 识别为工作台登录态。
- 未触碰：生产服务器配置、真实数据库迁移、真实云资源、真实支付能力。
- 仍是过渡：repository 默认实现仍通过 Supabase service client 访问国内 Auth 草案表，接口已隔离，后续可替换为 TencentDB/PostgreSQL 驱动。

## 已实现范围
- 新增 `lib/auth/repository.ts`：定义 `DomesticAuthRepository` 边界，集中封装 identity、session、email token、role/profile 查询。
- 新增 `lib/auth/session.ts`：提供 `getCurrentDomesticUser()`、`requireDomesticUser()`、`hasDomesticRole()`。
- 重构 `lib/auth/service.ts`：注册、登录、重发验证、邮箱验证、找回密码、重置密码均调用 repository。
- 更新 `app/(auth)/actions.ts`：退出登录时按 `msh_session` hash 撤销 session，并清理 cookie。
- 更新 `app/(workspace)/workspace/layout.tsx`：优先识别 domestic session，识别失败后回退 Supabase Auth。
- 更新 `app/(workspace)/workspace/settings/page.tsx`：domestic session 可渲染基础账号身份、角色切换和绑定邮箱信息；开发者申请/邮箱绑定仍提示处于 Supabase 过渡路径。
- 补充测试：
  - `tests/unit/auth/domestic-session.test.ts`
  - `tests/unit/auth/domestic-token-flow.test.ts`
  - `tests/unit/workspace-settings-ui.test.ts`

## 关键行为
- session 原文只读取自 `msh_session` cookie；repository 只接收 `hashToken(rawSessionToken)`。
- 邮箱验证/重置 token 原文只进入邮件链接；repository 只保存和消费 token hash。
- 重发验证邮件和重置邮件前统一调用 `replaceEmailToken(...)`，由 repository 负责撤销旧未消费 token 后插入新 token。
- token 消费统一调用 `consumeEmailTokenOnce(...)`，服务层不再执行 `findUsableToken()` 后 `consumeToken()` 的双步骤窗口。
- 重置密码成功后调用 `revokeSessionsForIdentity(...)` 撤销旧 session。
- disabled 或 suspended 用户在 `getCurrentDomesticUser()` 中被视为未登录。

## 过渡实现说明
- `SupabaseTransitionDomesticAuthRepository` 仍使用 `createServiceClient()`，但调用点已被限制在 repository 内。
- 当前 repository 假定存在 Agent2 SQL 草案表/函数，例如 `auth_identities`、`auth_sessions`、`auth_email_tokens`、`consume_auth_email_token`。
- `replaceEmailToken(...)` 在接口层表达为单一 repository 方法；过渡实现使用先撤销再插入。迁移到 TencentDB/PostgreSQL 时建议改为事务或函数，完全匹配 partial unique 约束。
- settings 页面仅完成 domestic session 的基础识别，不迁移完整开发者申请、邮箱绑定、后台和全站 API。

## 验证结果
- 通过：`pnpm exec vitest run tests/unit/auth/domestic-auth.test.ts tests/unit/auth/domestic-session.test.ts tests/unit/auth/domestic-token-flow.test.ts tests/unit/auth/login-page.test.tsx tests/unit/auth/register-page.test.tsx tests/unit/auth/password-recovery-pages.test.tsx tests/unit/workspace-settings-ui.test.ts`
- 通过：`pnpm typecheck`
- 通过：`pnpm lint -- 'app/(auth)' lib/auth tests/unit/auth`
- 通过：`pnpm build`

## 给 Codex / 总设计师的建议
1. 验收 `DomesticAuthRepository` 接口是否满足 TencentDB/PostgreSQL 替换要求。
2. 验收 Agent2 SQL 的 `consume_auth_email_token` 是否与 `consumeEmailTokenOnce(...)` 返回结构一致。
3. 下一步把 repository 过渡实现从 Supabase service client 切换到国内 PostgreSQL driver，并把 `replaceEmailToken(...)` 做成事务/函数。
4. 后续再迁移 settings 内的开发者申请、邮箱绑定和工作台 API，不建议本轮继续扩大范围。
