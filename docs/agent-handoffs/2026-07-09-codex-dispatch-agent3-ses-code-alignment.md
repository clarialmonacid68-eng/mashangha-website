# Codex Dispatch: Agent3 SES Code Alignment

Date: 2026-07-09
Dispatcher: Codex
Target thread: Agent3后台管理员
Scope: code-level alignment for Tencent Cloud SES auth email reliability

## Background

Agent3 has completed the SES smoke documentation:

- `docs/agent-handoffs/2026-07-08-agent3-ses-smoke-plan.md`
- `docs/deployment/tencent-cloud-ses-smoke-checklist.md`

Codex accepted Agent2's Auth RPC alignment and the local non-production dry-run is passing. The next independent task is to close the code gaps called out by Agent3's SES report before real mailbox smoke testing.

## Task For Agent3

Continue as **Agent3后台管理员**. The user has explicitly defined Agent1/Agent2/Agent3 as the three fixed project sidebar threads. You are Agent3.

Your task is to implement the code-level SES email sender alignment needed for reliable registration verification and password reset emails.

### Read First

- `lib/auth/email.ts`
- `lib/auth/service.ts`
- `tests/unit/auth/domestic-token-flow.test.ts`
- `docs/agent-handoffs/2026-07-08-agent3-ses-smoke-plan.md`
- `docs/deployment/tencent-cloud-ses-smoke-checklist.md`
- `docs/deployment/generated/tencent-cloud-domestic-env.example`

### Allowed Files

Keep this task narrow. You may edit or add:

- `lib/auth/email.ts`
- `tests/unit/auth/email.test.ts` or another focused auth email unit test file
- `docs/agent-handoffs/2026-07-09-agent3-ses-code-alignment-result.md`

If you need to touch any other file, explain why in the handoff and keep it minimal.

### Required Implementation

1. **Choose SES template by email kind**
   - For verification emails, prefer `TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID`.
   - For password reset emails, prefer `TENCENTCLOUD_SES_RESET_TEMPLATE_ID`.
   - If the specific template ID is absent, fall back to `TENCENTCLOUD_SES_TEMPLATE_ID`.
   - If no template ID exists, keep the current `Simple` fallback for local/transition use, but document that production smoke should use reviewed templates.
   - Validate configured template IDs as positive integers before sending.

2. **Expose/log safe SES metadata**
   - Return useful metadata from `sendAuthEmail`, such as provider, template id, SES RequestId, and SES MessageId when available.
   - On success/failure, log only safe structured fields:
     - `kind`
     - provider
     - template id
     - recipient hash
     - SES RequestId / MessageId if available
     - error code/message when failed
   - Do not log plaintext recipient emails in production paths.
   - Do not log full verification/reset links or tokens.

3. **Keep existing boundaries**
   - `AUTH_EMAIL_PROVIDER=console` remains local/development only.
   - `AUTH_EMAIL_PROVIDER=smtp` remains blocked.
   - Do not send real emails.
   - Do not connect to Tencent Cloud.
   - Do not add real secrets or example secret values.
   - Do not touch payment.

### Required Tests

Add focused tests that cover:

- Verification emails use `TENCENTCLOUD_SES_VERIFY_TEMPLATE_ID` when set.
- Reset emails use `TENCENTCLOUD_SES_RESET_TEMPLATE_ID` when set.
- Generic `TENCENTCLOUD_SES_TEMPLATE_ID` is used as fallback.
- Invalid template IDs fail before sending.
- Tencent SES success response metadata is returned or logged safely.
- Tencent SES failure does not leak secret values, full links, or plaintext email in production logs.
- Console provider still works for local development and does not require Tencent env.

Mock `fetch`; do not perform network calls.

### Verification Commands

Run:

```bash
pnpm exec vitest run tests/unit/auth/email.test.ts
pnpm typecheck
pnpm lint -- lib/auth tests/unit/auth
git diff --check -- lib/auth/email.ts tests/unit/auth docs/agent-handoffs/2026-07-09-agent3-ses-code-alignment-result.md
```

Also run a sensitive scan over changed files. It must not report real secrets, passwords, auth codes, database URLs, or raw reset/verify tokens.

### Handoff Output

Create:

- `docs/agent-handoffs/2026-07-09-agent3-ses-code-alignment-result.md`

Include:

- What changed.
- Exact behavior for template selection.
- What metadata is returned/logged.
- Test commands and results.
- Any risk that still blocks real SES smoke.
- What Codex should verify next.

## Codex Acceptance Checklist

Codex should verify:

- Template selection is kind-aware and has safe fallback.
- No plaintext recipient email is logged in SES production path.
- No secrets or links are logged.
- Unit tests cover success/failure/template selection.
- Typecheck/lint pass.
- No production cloud calls were made.
