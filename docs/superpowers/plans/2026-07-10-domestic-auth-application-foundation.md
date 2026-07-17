# Domestic Auth Application Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Commit the accepted domestic Auth/SQL/SES foundation and make domestic `msh_session` the only identity source for global navigation, logout, workspace layout, and workspace settings.

**Architecture:** A request actor module wraps the existing domestic session repository and is the only application-facing identity API. Server Components and Server Actions resolve the actor on the server; no browser-supplied user id is trusted. Supabase remains a temporary database transport, but this slice removes Supabase Auth from global entry points before domain-by-domain authorization migration.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript 5, Supabase PostgreSQL transition client, Vitest 4, ESLint 9.

## Global Constraints

- `msh_session` is the only new-session identity source.
- Existing user UUID values must not change.
- Existing Supabase password hashes are not migrated; existing users enter domestic Auth through bound-email password reset.
- No phone number, SMS code, or phone-based recovery is introduced.
- `PAYMENT_PROVIDER=mock` remains unchanged and mock payment confirmation remains disabled.
- No database URL, email authorization code, Tencent Cloud Secret, Supabase service key, test password, raw session token, or archive file may be committed.
- Each behavior change follows RED, GREEN, REFACTOR and is committed independently.

## File Structure

- `lib/auth/actor.ts`: stable application identity interface over domestic sessions.
- `tests/unit/auth/request-actor.test.ts`: actor resolution and role authorization tests.
- `tests/unit/auth/domestic-entrypoints.test.ts`: source-level migration guards for global entry points.
- `app/(marketing)/layout.tsx`: server-side domestic user display.
- `app/actions/auth.ts`: domestic logout actions with redirects.
- `components/workspace/workspace-shell.tsx`: server-action logout form without a browser Supabase client.
- `app/(workspace)/workspace/layout.tsx`: domestic actor-only workspace authorization.
- `app/(workspace)/workspace/settings/page.tsx`: domestic actor-only role switch and settings rendering.
- `tests/unit/components/layout-shells.test.tsx`: global header and workspace logout behavior.
- `tests/unit/workspace-settings-ui.test.ts`: domestic-only settings source guard.

---

### Task 1: Commit the Accepted Domestic Auth Foundation

**Files:**
- Commit code: `app/(auth)/actions.ts`, `app/(auth)/*.tsx`, `app/(workspace)/workspace/layout.tsx`, `app/(workspace)/workspace/settings/page.tsx`, `app/globals.css`, `lib/auth/domestic.ts`, `lib/auth/email.ts`, `lib/auth/repository.ts`, `lib/auth/service.ts`, `lib/auth/session.ts`
- Commit tests: `tests/unit/auth/*.test.ts`, `tests/unit/workspace-settings-ui.test.ts`
- Commit deployment controls: `docs/deployment/domestic-auth-dry-run-execution-checklist.md`, `docs/deployment/tencent-cloud-ses-smoke-checklist.md`, `docs/deployment/generated/domestic-auth-*.sql`, `docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml`, `scripts/run-domestic-auth-dry-run.mjs`
- Commit accepted handoffs: `docs/agent-handoffs/2026-07-08-*auth*.md`, `docs/agent-handoffs/2026-07-08-*domestic*.md`, `docs/agent-handoffs/2026-07-09-*auth*.md`, `docs/agent-handoffs/2026-07-09-*ses*.md`
- Exclude: `*.tar.gz`, `scripts/create-production-test-accounts.mjs`, July 3-5 production smoke documents, order UI changes, test credentials, and local environment files.

**Interfaces:**
- Consumes: accepted Agent1 repository/service/session implementation, Agent2 Auth RPC SQL, Agent3 Tencent SES sender.
- Produces: a recoverable Git baseline before full-site identity migration.

- [ ] **Step 1: Run focused Auth verification**

Run:

```bash
pnpm exec vitest run \
  tests/unit/auth/domestic-auth.test.ts \
  tests/unit/auth/domestic-repository.test.ts \
  tests/unit/auth/domestic-session.test.ts \
  tests/unit/auth/domestic-token-flow.test.ts \
  tests/unit/auth/email.test.ts \
  tests/unit/auth/login-page.test.tsx \
  tests/unit/auth/password-recovery-pages.test.tsx \
  tests/unit/auth/register-page.test.tsx \
  tests/unit/workspace-settings-ui.test.ts
```

Expected: all listed files pass with zero failures.

- [ ] **Step 2: Run static verification**

Run:

```bash
pnpm typecheck
pnpm lint -- app lib/auth tests/unit/auth tests/unit/workspace-settings-ui.test.ts
```

Expected: both commands exit 0.

- [ ] **Step 3: Stage only the accepted code and tests**

Run:

```bash
git add \
  'app/(auth)/actions.ts' \
  'app/(auth)/forgot-password/page.tsx' \
  'app/(auth)/login/page.tsx' \
  'app/(auth)/register/page.tsx' \
  'app/(auth)/reset-password/page.tsx' \
  'app/(auth)/verify/page.tsx' \
  'app/(workspace)/workspace/layout.tsx' \
  'app/(workspace)/workspace/settings/page.tsx' \
  app/globals.css \
  lib/auth/domestic.ts \
  lib/auth/email.ts \
  lib/auth/repository.ts \
  lib/auth/service.ts \
  lib/auth/session.ts \
  tests/unit/auth \
  tests/unit/workspace-settings-ui.test.ts
git diff --cached --check
git diff --cached --name-only
```

Expected: no archive, credential, order page, production-test-account script, or unrelated July 3-5 file is listed.

- [ ] **Step 4: Commit the accepted code baseline**

Run:

```bash
git commit -m "feat(auth): add domestic email authentication foundation"
```

Expected: one commit containing only domestic Auth application code and tests.

- [ ] **Step 5: Stage and commit migration controls**

Run:

```bash
git add \
  docs/deployment/domestic-auth-dry-run-execution-checklist.md \
  docs/deployment/tencent-cloud-ses-smoke-checklist.md \
  docs/deployment/generated/domestic-auth-schema.sql \
  docs/deployment/generated/domestic-auth-cutover-dry-run.sql \
  docs/deployment/generated/domestic-auth-cutover-rollback.sql \
  docs/deployment/generated/domestic-auth-local-fixture.sql \
  docs/deployment/generated/docker-compose.domestic-auth-dry-run.yml \
  scripts/run-domestic-auth-dry-run.mjs \
  docs/agent-handoffs/2026-07-08-agent1-auth-repository-transaction-result.md \
  docs/agent-handoffs/2026-07-08-agent1-domestic-auth-design.md \
  docs/agent-handoffs/2026-07-08-agent1-domestic-auth-implementation.md \
  docs/agent-handoffs/2026-07-08-agent2-auth-rpc-alignment-result.md \
  docs/agent-handoffs/2026-07-08-agent2-domestic-auth-cutover-plan.md \
  docs/agent-handoffs/2026-07-08-codex-agent1-auth-repository-transaction-acceptance.md \
  docs/agent-handoffs/2026-07-08-codex-domestic-auth-control-next-steps.md \
  docs/agent-handoffs/2026-07-08-codex-local-domestic-auth-dry-run.md \
  docs/agent-handoffs/2026-07-09-agent3-ses-code-alignment-result.md \
  docs/agent-handoffs/2026-07-09-codex-agent2-auth-rpc-alignment-acceptance.md \
  docs/agent-handoffs/2026-07-09-codex-agent3-ses-code-alignment-acceptance.md \
  docs/agent-handoffs/2026-07-09-codex-dispatch-agent3-ses-code-alignment.md
git diff --cached --check
git commit -m "docs(auth): add domestic migration and SES controls"
```

Expected: one documentation/deployment commit with no secrets.

### Task 2: Add the Request Actor Boundary

**Files:**
- Create: `lib/auth/actor.ts`
- Create: `tests/unit/auth/request-actor.test.ts`

**Interfaces:**
- Consumes: `getCurrentDomesticUser(options)` and `requireDomesticUser(options)` from `lib/auth/session.ts`.
- Produces: `RequestActor`, `getRequestActor`, `requireRequestActor`, and `requireActorRole`.

- [ ] **Step 1: Write the failing actor test**

Create `tests/unit/auth/request-actor.test.ts` with:

```ts
import { describe, expect, it } from "vitest";

import { requireActorRole } from "@/lib/auth/actor";

const actor = {
  developerReviewStatus: "approved" as const,
  email: "developer@example.com",
  id: "user-1",
  isSuspended: false,
  roles: ["customer", "developer"] as ("customer" | "developer")[],
  status: "active" as const,
};

describe("request actor authorization", () => {
  it("returns the actor when the required role is present", () => {
    expect(requireActorRole(actor, "developer")).toBe(actor);
  });

  it("rejects an actor without the required role", () => {
    expect(() => requireActorRole(actor, "admin")).toThrow("forbidden");
  });
});
```

- [ ] **Step 2: Verify RED**

Run:

```bash
pnpm exec vitest run tests/unit/auth/request-actor.test.ts
```

Expected: FAIL because `@/lib/auth/actor` does not exist.

- [ ] **Step 3: Implement the actor boundary**

Create `lib/auth/actor.ts` with:

```ts
import type { AccountRole } from "@/lib/auth/guards";
import type { DomesticCurrentUser } from "@/lib/auth/repository";
import {
  getCurrentDomesticUser,
  requireDomesticUser,
  type DomesticSessionOptions,
} from "@/lib/auth/session";

export type RequestActor = DomesticCurrentUser;

export function getRequestActor(options: DomesticSessionOptions = {}) {
  return getCurrentDomesticUser(options);
}

export function requireRequestActor(options: DomesticSessionOptions = {}) {
  return requireDomesticUser(options);
}

export function requireActorRole<T extends RequestActor>(
  actor: T,
  role: AccountRole,
) {
  if (!actor.roles.includes(role)) {
    throw new Error("forbidden");
  }

  return actor;
}
```

- [ ] **Step 4: Verify GREEN and commit**

Run:

```bash
pnpm exec vitest run tests/unit/auth/request-actor.test.ts tests/unit/auth/domestic-session.test.ts
pnpm typecheck
git add lib/auth/actor.ts tests/unit/auth/request-actor.test.ts
git commit -m "feat(auth): add domestic request actor boundary"
```

Expected: tests and typecheck pass; one focused commit is created.

### Task 3: Migrate Marketing Identity and Logout

**Files:**
- Create: `tests/unit/auth/domestic-entrypoints.test.ts`
- Modify: `app/(marketing)/layout.tsx`
- Modify: `app/actions/auth.ts`
- Modify: `components/workspace/workspace-shell.tsx`
- Modify: `tests/unit/components/layout-shells.test.tsx`

**Interfaces:**
- Consumes: `getRequestActor()` and `signOutDomesticAction()`.
- Produces: marketing account display and logout flows that do not call Supabase Auth.

- [ ] **Step 1: Write the failing source guard**

Create `tests/unit/auth/domestic-entrypoints.test.ts` with:

```ts
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

function source(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8");
}

describe("domestic auth global entrypoints", () => {
  it("uses the request actor in the marketing layout", () => {
    const layout = source("app/(marketing)/layout.tsx");
    expect(layout).toContain("getRequestActor");
    expect(layout).not.toContain("auth.getUser");
  });

  it("uses domestic logout in site and workspace actions", () => {
    expect(source("app/actions/auth.ts")).toContain("signOutDomesticAction");
    expect(source("components/workspace/workspace-shell.tsx")).not.toContain(
      "auth.signOut",
    );
  });
});
```

- [ ] **Step 2: Verify RED**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-entrypoints.test.ts
```

Expected: FAIL because marketing and logout still use Supabase Auth.

- [ ] **Step 3: Replace global identity and logout**

Use this implementation in `app/(marketing)/layout.tsx`:

```tsx
import type { ReactNode } from "react";

import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";
import { getRequestActor } from "@/lib/auth/actor";

export default async function MarketingLayout({ children }: { children: ReactNode }) {
  const actor = await getRequestActor();

  return (
    <>
      <SiteHeader userEmail={actor?.email ?? null} />
      {children}
      <SiteFooter />
    </>
  );
}
```

Use domestic logout in `app/actions/auth.ts`:

```ts
"use server";

import { redirect } from "next/navigation";

import { signOutDomesticAction } from "@/app/(auth)/actions";

export async function signOutToHome() {
  await signOutDomesticAction();
  redirect("/");
}

export async function signOutToLogin() {
  await signOutDomesticAction();
  redirect("/login");
}
```

Convert `WorkspaceShell` logout to a server-action form:

```tsx
import { signOutToLogin } from "@/app/actions/auth";

<form action={signOutToLogin}>
  <button className="application-sign-out" type="submit">
    退出登录
  </button>
</form>
```

Remove the browser Supabase client import, `handleSignOut`, and the `"use client"` directive when no remaining client-only behavior requires it.

- [ ] **Step 4: Update the shell test and verify GREEN**

Change the workspace shell test to assert a form button exists and remove expectations for `window.location.assign` or browser `auth.signOut`.

Run:

```bash
pnpm exec vitest run \
  tests/unit/auth/domestic-entrypoints.test.ts \
  tests/unit/components/layout-shells.test.tsx
pnpm typecheck
```

Expected: both test files and typecheck pass.

- [ ] **Step 5: Commit**

Run:

```bash
git add \
  'app/(marketing)/layout.tsx' \
  app/actions/auth.ts \
  components/workspace/workspace-shell.tsx \
  tests/unit/auth/domestic-entrypoints.test.ts \
  tests/unit/components/layout-shells.test.tsx
git commit -m "feat(auth): migrate global identity and logout to domestic sessions"
```

### Task 4: Remove the Workspace Supabase Auth Fallback

**Files:**
- Modify: `app/(workspace)/workspace/layout.tsx`
- Modify: `app/(workspace)/workspace/settings/page.tsx`
- Modify: `tests/unit/workspace-settings-ui.test.ts`
- Modify: `tests/unit/auth/domestic-entrypoints.test.ts`

**Interfaces:**
- Consumes: `requireRequestActor()` and existing workspace role helpers.
- Produces: workspace layout, role switching, and account rendering that depend only on domestic Session.

- [ ] **Step 1: Add failing workspace source guards**

Append to `tests/unit/auth/domestic-entrypoints.test.ts`:

```ts
it("removes Supabase Auth fallback from workspace identity pages", () => {
  for (const path of [
    "app/(workspace)/workspace/layout.tsx",
    "app/(workspace)/workspace/settings/page.tsx",
  ]) {
    const value = source(path);
    expect(value).toContain("requireRequestActor");
    expect(value).not.toContain("auth.getUser");
  }
});
```

Change the second settings source test to:

```ts
it("uses domestic auth as the only settings identity source", () => {
  const source = readFileSync(
    join(process.cwd(), "app/(workspace)/workspace/settings/page.tsx"),
    "utf8",
  );

  expect(source).toContain("requireRequestActor");
  expect(source).not.toContain("Supabase 过渡路径");
  expect(source).not.toContain("auth.getUser");
});
```

- [ ] **Step 2: Verify RED**

Run:

```bash
pnpm exec vitest run tests/unit/auth/domestic-entrypoints.test.ts tests/unit/workspace-settings-ui.test.ts
```

Expected: FAIL while the Supabase fallback remains.

- [ ] **Step 3: Make workspace layout domestic-only**

Replace the dual-auth branch with:

```tsx
const actor = await requireRequestActor();
const cookieStore = await cookies();
const usableRoles = getUsableWorkspaceRoles(
  actor.roles,
  actor.developerReviewStatus,
);
const role = resolveWorkspaceRole(
  usableRoles,
  cookieStore.get("workspace-role")?.value,
);

if (!role) {
  redirect("/login");
}

return (
  <WorkspaceShell canAccessAdmin={actor.roles.includes("admin")} role={role}>
    {children}
  </WorkspaceShell>
);
```

Remove `createClient`, `listCurrentUserRoles`, and `getDeveloperReviewStatus` imports from the layout.

- [ ] **Step 4: Make settings role switching and rendering domestic-only**

Use `const actor = await requireRequestActor()` in `switchRole()` and the page component. Render `SettingsContent` from `actor.id`, `actor.email`, `actor.roles`, and `actor.developerReviewStatus`.

For accounts without a developer role, render a normal link instead of the old Supabase-auth action:

```tsx
<Button href="/workspace/developer/apply" variant="secondary">
  申请开发者认证
</Button>
```

Remove `applyForDeveloper`, `createClient`, `listCurrentUserRoles`, `getDeveloperReviewStatus`, the `domesticAuth` prop, and all Supabase transition copy.

- [ ] **Step 5: Verify GREEN and commit**

Run:

```bash
pnpm exec vitest run \
  tests/unit/auth/domestic-entrypoints.test.ts \
  tests/unit/workspace-settings-ui.test.ts \
  tests/unit/workspace-entry-page.test.ts \
  tests/unit/auth/guards.test.ts
pnpm typecheck
pnpm lint -- \
  'app/(workspace)/workspace/layout.tsx' \
  'app/(workspace)/workspace/settings/page.tsx' \
  lib/auth \
  tests/unit/auth \
  tests/unit/workspace-settings-ui.test.ts
git add \
  'app/(workspace)/workspace/layout.tsx' \
  'app/(workspace)/workspace/settings/page.tsx' \
  tests/unit/auth/domestic-entrypoints.test.ts \
  tests/unit/workspace-settings-ui.test.ts
git commit -m "feat(auth): require domestic sessions for workspace identity"
```

Expected: tests, typecheck, and lint pass; workspace identity files contain no `auth.getUser()`.

### Task 5: Foundation Verification and Next-Slice Handoff

**Files:**
- Create: `docs/agent-handoffs/2026-07-10-codex-domestic-auth-application-foundation.md`

**Interfaces:**
- Consumes: Tasks 1-4.
- Produces: evidence and the exact remaining `auth.getUser()` inventory for domain migration.

- [ ] **Step 1: Run full focused verification**

Run:

```bash
pnpm exec vitest run tests/unit/auth tests/unit/components/layout-shells.test.tsx tests/unit/workspace-settings-ui.test.ts
pnpm typecheck
pnpm lint
pnpm build
```

Expected: all commands exit 0.

- [ ] **Step 2: Produce the remaining dependency inventory**

Run:

```bash
rg -n "auth\.getUser\(\)" app lib/domain lib/payments lib/security
```

Expected: no matches in marketing layout, global logout, workspace layout, or workspace settings. Remaining matches are grouped into demand/quote/developer/product, order/file/dispute, and notification/purchase/audit slices.

- [ ] **Step 3: Write the handoff with exact evidence**

Create the handoff with these sections and actual command results:

```markdown
# Codex Domestic Auth Application Foundation Result

## Verdict
## Commits
## Files Changed
## RED-GREEN Evidence
## Verification Commands and Results
## Remaining auth.getUser Inventory
## Security Notes
## Next Slice
```

- [ ] **Step 4: Commit the evidence**

Run:

```bash
git add docs/agent-handoffs/2026-07-10-codex-domestic-auth-application-foundation.md
git commit -m "docs(auth): record domestic application foundation verification"
```

Expected: the handoff records evidence without credentials or raw tokens.

## Subsequent Plans

After this foundation passes, write and execute three separate TDD plans in order:

1. Demand, quote, developer, and product explicit-actor authorization.
2. Order, file, dispute, notification, and purchase explicit-actor authorization.
3. API Route, audit/admin authorization, zero-scan, integration tests, clone dry-run, and SES mailbox smoke gates.
