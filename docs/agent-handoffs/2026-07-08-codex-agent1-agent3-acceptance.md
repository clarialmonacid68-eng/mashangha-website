# Codex 验收记录：Agent1 国内 Auth 与 Agent3 SES Smoke

日期：2026-07-08
验收人：Codex / 总设计师线程
范围：

- Agent1：国内 Auth 第一阶段代码闭环
- Agent3：腾讯云 SES 邮件稳定性 smoke 准备文档

## 结论

- Agent1：代码层通过验收，可以作为国内 Auth 第一阶段基线保留；暂不建议直接生产切换。
- Agent3：文档层通过验收，可以作为腾讯云 SES 控制台配置和真实邮箱 smoke 的执行清单。
- 当前最大阻断不是页面或测试，而是数据库 cutover：现有 `profiles.id` 仍外键引用 Supabase `auth.users(id)`，而 Agent1 注册新账号会创建 `auth_identities` 并插入 `profiles`。在外键未切到 `auth_identities(id)` 之前，真实注册链路可能在 `profiles` 插入处失败。

## Agent1 验收

### 认可项

- 新增 `lib/auth/repository.ts`，把 `auth_identities`、`auth_sessions`、`auth_email_tokens` 的读写集中到 repository 边界。
- 新增 `lib/auth/session.ts`，提供 `getCurrentDomesticUser()`、`requireDomesticUser()`、`hasDomesticRole()`。
- `lib/auth/service.ts` 不再在服务层做 `find token -> consume token` 的双步骤窗口，改为 `consumeEmailTokenOnce(...)`。
- 注册、登录、重发验证、邮箱验证、找回密码、重置密码均可通过 repository 注入测试。
- `/workspace/layout` 与 `/workspace/settings` 已能优先识别 `msh_session`，识别失败后回退 Supabase Auth。
- 退出登录会按 `msh_session` hash 撤销 session 并清 cookie。

### 仍需注意

- `SupabaseTransitionDomesticAuthRepository` 仍是过渡实现，内部使用 `createServiceClient()`；这符合本轮边界，但不是最终国内后端。
- `createIdentityWithCustomerRole(...)` 依次插入 `auth_identities`、`profiles`、`user_roles`，目前不是事务。迁到 TencentDB/PostgreSQL 时必须改成事务或数据库函数。
- 现有 Supabase 迁移中 `profiles.id` 仍引用 `auth.users(id)`；Agent2 的 schema 草案只把 cutover SQL 写成 reviewed step，尚未执行。
- `/workspace/settings` 对 domestic 用户暂不开放开发者申请动作，这符合“第一阶段只识别 session”的小步边界，但后续必须迁移开发者申请路径。

### 生产切换阻断

在以下条件未满足前，不建议把国内 Auth 作为生产主登录链路：

1. `auth_identities`、`auth_email_tokens`、`auth_sessions` 已在目标数据库创建。
2. `consume_auth_email_token(...)` 与 repository 的 `consumeEmailTokenOnce(...)` 参数和返回结构一致。
3. `profiles.id` 外键已从 `auth.users(id)` 切到 `auth_identities(id)`，或注册创建 profile 的逻辑改成兼容当前外键。
4. `createIdentityWithCustomerRole(...)` 改为事务化，避免 identity 创建成功但 profile/role 失败。
5. 腾讯云 SES 发件域名、发件地址、模板和 env 已配置。

## Agent3 验收

### 认可项

- SES 控制台配置步骤清楚：发信域名、发件地址、模板、DNS、事件通知。
- DNS 检查覆盖 MX / SPF / DKIM / DMARC。
- 模板明确只做邮箱验证和找回密码，不引入手机号、短信验证码或营销文案。
- 真实邮箱 smoke 表格覆盖 QQ、163、企业邮箱，包含注册验证、重发验证、找回密码、token 过期/重复点击、垃圾箱/拒收/延迟。
- 排查字段包含 RequestId、MessageId、template id、error code、delivery/bounce/spamreport。
- 明确当前不发送真实邮件、不连接腾讯云、不写密钥。

### 需要后续代码衔接

- `lib/auth/email.ts` 当前只读取 `TENCENTCLOUD_SES_TEMPLATE_ID`，首期可用通用模板；如果创建验证/重置两个模板，后续需按 `kind` 选择不同模板 ID。
- `sendTencentSesEmail()` 当前不向上返回或记录腾讯云 `RequestId` / `MessageId`；真实 smoke 前建议补结构化日志。
- SES 事件通知 callback endpoint 目前未实现；首轮可以先做控制台发送结果 + 应用日志核对，不把事件闭环算作已完成。

## 本轮验证命令

```bash
pnpm exec vitest run tests/unit/auth/domestic-auth.test.ts tests/unit/auth/domestic-session.test.ts tests/unit/auth/domestic-token-flow.test.ts tests/unit/auth/login-page.test.tsx tests/unit/auth/register-page.test.tsx tests/unit/auth/password-recovery-pages.test.tsx tests/unit/workspace-settings-ui.test.ts
pnpm typecheck
pnpm lint -- 'app/(auth)' lib/auth tests/unit/auth
git diff --check -- docs/agent-handoffs/2026-07-08-agent3-ses-smoke-plan.md docs/deployment/tencent-cloud-ses-smoke-checklist.md
pnpm build
```

结果：

- Vitest：7 个测试文件 / 27 个测试通过。
- Typecheck：通过。
- Lint：通过。
- Agent3 文档 diff check：通过。
- Build：通过，45 个 app route/static 页面完成构建。

## 下一步建议

### 立即让 Agent2 做

准备“国内 Auth 数据库 cutover 可执行草案”，但不执行生产迁移：

- 从 `domestic-auth-schema.sql` 拆出可 dry-run 的迁移步骤。
- 明确 `profiles.id` 外键切换脚本、回滚脚本、验证 SQL。
- 把 `createIdentityWithCustomerRole(...)` 需要的事务/函数草案写出，确保 identity/profile/customer role 要么全部成功，要么全部失败。
- 核对 `consume_auth_email_token(...)` 的参数顺序、返回结构和 repository 调用一致。

### Codex 后续做

- 验收 Agent2 cutover 草案。
- 补 `lib/auth/email.ts` 的 SES `RequestId` / `MessageId` 日志或返回结构。
- 在 SES 控制台配置完成后，按 Agent3 清单做 QQ / 163 / 企业邮箱真实 smoke。
