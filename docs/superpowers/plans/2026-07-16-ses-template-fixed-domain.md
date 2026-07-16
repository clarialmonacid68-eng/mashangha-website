# Tencent SES Fixed-Domain Template Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Submit Tencent SES template data that keeps the `mshcode.com/` prefix fixed and passes only a relative action path without its leading slash as a variable.

**Architecture:** `sendTencentSesEmail` derives `link_path` from the existing complete auth URL only when a Tencent template is selected. The fixed template domain remains in Tencent SES; plain fallback emails continue to use the original full URL.

**Tech Stack:** Next.js, TypeScript, Vitest, Tencent Cloud SES API.

## Global Constraints

- Do not modify production environment variables, services, database, DNS, or deployment.
- Template variables may contain only a relative path and query string; the domain remains literal in Tencent SES.
- Do not log recipients, tokens, complete links, or Tencent credentials.

---

### Task 1: Derive safe Tencent template link data

**Files:**
- Modify: `lib/auth/email.ts`
- Test: `tests/unit/auth/email.test.ts`

**Interfaces:**
- Consumes: `SendAuthEmailInput.link` as the complete auth URL built by `lib/auth/service.ts`.
- Produces: Tencent `TemplateData` with `link_path`, `action`, and `title`.

- [ ] **Step 1: Write the failing test**

```ts
expect(JSON.parse(getPayload(fetchMock).Template.TemplateData)).toMatchObject({
  link_path: "verify?token=redacted-verify-token",
});
expect(JSON.parse(getPayload(fetchMock).Template.TemplateData)).not.toHaveProperty("link");
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/unit/auth/email.test.ts`

Expected: FAIL because the payload currently exposes `link` and has no `link_path`.

- [ ] **Step 3: Write minimal implementation**

```ts
const url = new URL(input.link);
const origin = process.env.TENCENTCLOUD_SES_TEMPLATE_ORIGIN ?? "https://www.mshcode.com";

if (url.origin !== origin) {
  throw new Error("invalid_tencent_ses_template_link_origin");
}

return `${url.pathname.slice(1)}${url.search}${url.hash}`;
```

Use the return value as `link_path` in `TemplateData`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test tests/unit/auth/email.test.ts`

Expected: PASS with no token or complete link in logging assertions.

- [ ] **Step 5: Run focused static checks**

Run: `pnpm typecheck && pnpm lint`

Expected: both commands exit 0.

### Task 2: Resubmit Guangzhou SES template

**Files:**
- Modify: Tencent SES Guangzhou template `mshcode-account-action` (console resource, ID `54131`)

**Interfaces:**
- Consumes: fixed template text with literal `https://www.mshcode.com` followed by `{{link_path}}`.
- Produces: a new Tencent SES review request.

- [ ] **Step 1: Replace the link line**

```text
{{action}}：
https://www.mshcode.com/{{link_path}}
```

- [ ] **Step 2: Submit for review**

Submit the existing Guangzhou template. Expect a Tencent identity-verification prompt if the console session requires it.

- [ ] **Step 3: Verify state**

Confirm the template list reports `审核中`. Do not set any template ID in the shadow environment until Tencent marks it approved.
