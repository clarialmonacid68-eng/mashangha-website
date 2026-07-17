# Agent3 SES 邮件发送器代码对齐结果

日期：2026-07-09
执行人：Agent3 后台管理员
环境：本地开发环境；未连接腾讯云；未发送真实邮件
范围：`lib/auth/email.ts`、`tests/unit/auth/email.test.ts`

## 结论

- 已补齐 SES sender 的模板选择、正整数校验、返回元数据和安全日志。
- 仍未开始真实邮箱 smoke；真实 smoke 仍需腾讯云 SES 控制台资源、已审核模板、服务器 env、Agent1 Auth 部署环境。
- `AUTH_EMAIL_PROVIDER=console` 仍作为本地开发路径；`AUTH_EMAIL_PROVIDER=smtp` 继续 blocked。
- 未触碰支付，真实资金继续 blocked。

## 改了什么

修改：

- `lib/auth/email.ts`
  - `sendAuthEmail()` 现在返回 `AuthEmailSendResult`。
  - SES 发送成功时返回 provider、kind、recipient hash、template id、SES RequestId、SES MessageId。
  - SES 成功/失败均写安全结构化日志。
  - 生产 SES 路径不记录明文收件邮箱、不记录完整验证/重置链接、不记录 token、不记录 Secret。
  - 模板 ID 发送前做正整数校验。

新增：

- `tests/unit/auth/email.test.ts`
  - 覆盖模板选择、fallback、非法模板、成功元数据、失败安全日志、console provider 本地路径。

本轮没有修改：

- `lib/auth/service.ts`
- `app/**`
- `supabase/**`
- 支付相关文件
- 生产服务器配置

## 模板选择规则

准确规则：

1. `kind=verify` 时优先读取 `TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID`。
2. `kind=reset` 时优先读取 `TENCENTCLOUD_SES_RESET_TEMPLATE_ID`。
3. 如果对应专用模板变量不存在，回退读取 `TENCENTCLOUD_SES_TEMPLATE_ID`。
4. 如果没有任何模板变量，保留 `Simple` HTML/Text fallback。
5. 只要读取到了某个模板变量，就必须是正整数；否则在调用 `fetch` 前抛出：
   - `invalid_env:TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID`
   - `invalid_env:TENCENTCLOUD_SES_RESET_TEMPLATE_ID`
   - `invalid_env:TENCENTCLOUD_SES_TEMPLATE_ID`

生产说明：

- 真实 SES smoke 应使用已审核模板，不应依赖 `Simple` fallback。
- 如果只准备一个通用模板，填 `TENCENTCLOUD_SES_TEMPLATE_ID` 即可。
- 如果准备两个模板，等控制台审核通过后分别填 verify/reset 专用变量。

## 返回和日志元数据

`sendAuthEmail()` 返回：

```ts
type AuthEmailSendResult = {
  kind: "reset" | "verify";
  provider: "console" | "tencent-ses";
  recipientHash: string;
  sesMessageId?: string;
  sesRequestId?: string;
  templateId?: number;
};
```

成功日志安全字段：

- `kind`
- `provider`
- `recipientHash`
- `templateId`
- `sesRequestId`
- `sesMessageId`

失败日志额外字段：

- `errorCode`
- `errorMessage`

明确不记录：

- 明文收件邮箱。
- 完整验证链接。
- 完整重置链接。
- 原始 token。
- `TENCENTCLOUD_SECRET_ID`。
- `TENCENTCLOUD_SECRET_KEY`。

## 测试命令与结果

已执行：

```bash
pnpm exec vitest run tests/unit/auth/email.test.ts
```

结果：1 个测试文件、7 个测试全部通过。

```bash
pnpm typecheck
```

结果：通过，`tsc --noEmit` 无错误。

```bash
pnpm lint -- lib/auth tests/unit/auth
```

结果：通过，ESLint 无错误。

```bash
git diff --check -- lib/auth/email.ts tests/unit/auth docs/agent-handoffs/2026-07-09-agent3-ses-code-alignment-result.md
```

结果：通过，无输出。

敏感信息扫描范围：

- `lib/auth/email.ts`
- `tests/unit/auth/email.test.ts`
- `docs/agent-handoffs/2026-07-09-agent3-ses-code-alignment-result.md`

扫描规则覆盖：

- 腾讯云/Supabase/支付变量赋真实值。
- `AKID...`、`sk-...`、JWT、数据库 URL。
- 历史用户密码、邮箱、`msh_verify_*`、`msh_reset_*` 原始 token 形态。
- 凭证类泄漏形态。

结果：无命中。

## 仍然阻断真实 SES smoke 的风险

- 腾讯云 SES 发信域名、DNS、发件地址、模板审核仍需在控制台完成。
- 服务器 `.env.production` 仍需配置真实 Secret 和模板 ID；不得提交仓库或发到聊天窗口。
- SES 事件通知 callback endpoint 仍未实现；当前只能记录发送 API 结果，不能闭环 delivered/bounce/spamreport。
- Agent1 国内 Auth 第一阶段需要部署到可测试环境。
- 真实邮箱 smoke 仍需 QQ、163、企业邮箱三个测试邮箱。
- `Simple` fallback 保留给本地/过渡，不应作为生产 smoke 通过标准。

## Codex 下一步验收

1. 核查模板选择是否符合 verify/reset/fallback 规则。
2. 核查 SES 生产路径日志不含明文邮箱、完整链接、token 或 Secret。
3. 核查测试是否 mock `fetch`，没有真实网络调用。
4. 核查 typecheck、lint、diff check 和敏感信息扫描结果。
5. 等 Agent1 部署和腾讯云控制台资源就绪后，再按 `docs/deployment/tencent-cloud-ses-smoke-checklist.md` 做真实邮箱 smoke。
