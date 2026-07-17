# Agent 2 Auth 邮箱账号-only 修改结果

日期：2026-07-02
执行人：Agent 2
范围：登录、注册、找回密码、账号设置、开发者资料、通知通道、当前部署/认证文档口径。
边界：未修改生产服务器、未配置 SMTP、未接触密钥、未执行数据库迁移。

## 结论

已将当前产品入口收敛为邮箱账号 + 密码：

- 不采集手机号。
- 不提供手机号找回密码。
- 不提供短信 OTP 登录、绑定或通知通道。
- 找回密码入口只要求邮箱，并走 Supabase `resetPasswordForEmail`。
- 重置密码页通过邮箱重置链接建立的 Supabase 会话调用 `updateUser({ password })`。
- `profiles.phone` 历史 schema 字段暂时保留，不做破坏性迁移。

## 扫描结果

扫描关键词：

```bash
rg -n "手机号|手机|短信|验证码|phone|sms|SMS|OTP|otp|Phone" app components lib tests README.md docs/deployment docs/auth docs/feasibility docs/architecture supabase/config.toml lib/db/types.ts supabase/migrations
```

主要发现：

- 前端手机号采集入口：
  - `components/account/contact-binding.tsx` 原先展示“登录手机号 / 绑定手机号 / 发送绑定验证码”，并调用 `auth.updateUser({ phone })`。
  - `app/(auth)/verify/page.tsx` 原先提供手机号短信验证码验证页面。
- 登录/注册：
  - `app/(auth)/login/page.tsx` 原先仅邮箱密码登录，但没有找回密码入口。
  - `app/(auth)/register/page.tsx` 已只采集邮箱和密码，需加强邮箱账号文案和测试。
- 开发者资料：
  - `app/(workspace)/workspace/developer/apply/page.tsx` 原先字段名为“联系方式”，没有强制手机号，但文案容易引导自由填写手机号。
- 通知：
  - `lib/notifications/types.ts` 与 `lib/notifications/service.ts` 仍包含 `sms` 外部通道。
  - `lib/notifications/sms.ts` 存在空实现。
  - 通知中心文案提到邮件和短信。
- 数据库：
  - `supabase/migrations/202606150001_identity.sql`、`docs/deployment/generated/production-migrations.sql`、`lib/db/types.ts` 中存在 `profiles.phone`。
  - 本轮只评估，不删除列。
- 文档：
  - README、腾讯云 preflight、短信决策、生产可行性和部署架构文档仍有手机号/SMS/OTP 旧口径。

## 修改文件

认证入口：

- `app/(auth)/login/page.tsx`
  - 登录文案改为邮箱账号 + 密码。
  - 增加 `/forgot-password` 找回密码入口。
  - 明确不采集手机号或短信验证码。
- `app/(auth)/register/page.tsx`
  - 注册文案改为邮箱注册。
  - 仍只采集邮箱、密码、确认密码。
- `app/(auth)/forgot-password/page.tsx`
  - 新增邮箱找回密码页面。
  - 调用 `resetPasswordForEmail(email, { redirectTo })`。
  - 回调目标为 `/auth/callback?next=/reset-password`。
- `app/(auth)/reset-password/page.tsx`
  - 新增重置密码页面。
  - 校验新密码和确认密码。
  - 调用 `auth.updateUser({ password })`。
- `app/(auth)/verify/page.tsx`
  - 移除短信验证码 UI 和 `verifyOtp({ phone })`。
  - 旧 `/verify` 入口直接重定向到 `/login`。

账号与开发者资料：

- `components/account/contact-binding.tsx`
  - 移除手机号 prop、手机号输入、短信绑定和 `auth.updateUser({ phone })`。
  - 保留邮箱绑定。
  - 增加“忘记密码时将通过此绑定邮箱接收重置邮件”的说明。
- `app/(workspace)/workspace/settings/page.tsx`
  - 不再传入 `user.phone`。
- `app/(workspace)/workspace/developer/apply/page.tsx`
  - “联系方式”改为“联系邮箱或作品主页”。
  - placeholder 引导填写邮箱或主页，不引导手机号。
- `app/(marketing)/rules/privacy/page.tsx`
  - 隐私政策移除“手机号”收集项。

通知：

- `lib/notifications/types.ts`
  - `NotificationChannel` 移除 `sms`。
- `lib/notifications/service.ts`
  - 所有外部通知事件改为 email-only。
- `lib/notifications/sms.ts`
  - 删除空的 SMS adapter。
- `app/(workspace)/workspace/notifications/page.tsx`
  - 文案改为“邮件发送失败不会影响业务事务”。

配置与文档：

- `supabase/config.toml`
  - 关闭 `[auth.sms] enable_signup`。
  - 移除本地 test phone OTP。
  - 关闭 Twilio placeholder。
- `README.md`
  - 增加当前认证口径：仅邮箱账号 + 密码，不采集手机号，不提供短信 OTP 或手机号找回密码。
- `docs/auth/sms-provider-decision.md`
  - 改为邮箱账号-only 认证方式决策。
- `docs/deployment/tencent-cloud-preflight.md`
  - 移除手机号 OTP 待办口径。
  - 改为生产 SMTP / 邮箱确认和重置邮件验收。
- `docs/feasibility/china-production-readiness.md`
  - 手机号 OTP 改为不适用。
  - 邮件测试聚焦 QQ、163、企业邮箱。
- `docs/architecture/production-hosting-decision.md`
  - 移除国内短信作为当前架构能力项。

测试：

- `tests/unit/auth/login-page.test.tsx`
  - 覆盖登录页只提供邮箱找回入口，且没有手机号输入或短信找回入口。
- `tests/unit/auth/register-page.test.tsx`
  - 覆盖注册页只采集邮箱和密码，不采集手机号。
- `tests/unit/auth/password-recovery-pages.test.tsx`
  - 覆盖找回密码页只要求邮箱，并调用 Supabase 邮箱重置。
  - 覆盖重置密码页更新密码并跳回登录。
- `tests/unit/account/contact-binding.test.tsx`
  - 覆盖账号设置绑定组件不再展示或采集手机号。
- `tests/unit/notifications/service.test.ts`
  - 覆盖外部通知 email-only，不再发送或跳过 SMS。

## 保留 `profiles.phone` 的原因

本轮没有删除数据库字段：

- `profiles.phone` 已存在于历史迁移 `202606150001_identity.sql` 与生成类型 `lib/db/types.ts`。
- 删除列属于破坏性 schema 迁移，可能影响历史数据、触发器 `handle_new_user`、生成 SQL bundle、生产库状态和回滚策略。
- 当前业务要求可通过前端和服务入口收敛实现：不再采集、不再展示为必要信息、不再用于找回密码。

建议单独迁移计划：

1. 只读盘点生产 `profiles.phone` 是否已有真实数据。
2. 确认触发器、RLS、后台导出、审计或外部流程是否依赖该字段。
3. 如需废弃，先新增文档和类型注释标记 deprecated，并停止写入。
4. 备份和验收后，再考虑删除列或保留为历史兼容字段。

## 测试结果

已执行：

```bash
pnpm exec vitest run tests/unit/auth/login-page.test.tsx tests/unit/auth/register-page.test.tsx tests/unit/auth/password-recovery-pages.test.tsx tests/unit/account/contact-binding.test.tsx tests/unit/notifications/service.test.ts
```

结果：5 个测试文件通过，9 个测试通过。

```bash
pnpm lint
```

结果：通过。

```bash
pnpm typecheck
```

结果：通过。

```bash
pnpm test
```

结果：31 个测试文件通过，8 个跳过；122 个测试通过，33 个跳过。

## 未覆盖项

- 未运行 Playwright E2E；本轮新增覆盖以单元测试为主。
- 未验证生产 SMTP；找回密码邮件能否送达仍取决于 Supabase 生产 SMTP 配置。
- 未执行 Supabase 迁移，也未修改 `profiles.phone` schema。
- 未检查生产库中历史 phone 数据量。
- 历史审计/交接文档中如引用过去手机号 OTP 方案，本轮没有逐条改写，只更新了当前 README、部署、认证决策和可行性文档口径。

## 验收建议

1. 在本地或预发打开 `/login`、`/register`、`/forgot-password`、`/reset-password`，确认没有手机号输入或短信验证码入口。
2. 在 Supabase Auth SMTP 可用后，使用真实邮箱验证找回密码邮件和 `/auth/callback?next=/reset-password` 回跳。
3. 后续如需彻底废弃 `profiles.phone`，按单独 schema 迁移计划执行，不要直接删列。
