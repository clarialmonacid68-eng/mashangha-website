# Authenticated Password Change Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable a signed-in user to replace their login password from account settings after verifying the current password, then invalidate every session for that identity.

**Architecture:** The settings page renders a small client form that calls a server action. The server action derives the identity from the authenticated request, delegates password verification and hashing to the domestic auth service, and clears the browser cookie only after an atomic repository RPC changes the password and revokes sessions. The Postgres and Supabase-transition adapters call the same database function; the forward-only migration and generated TencentDB schema define the same concurrency boundary.

**Tech Stack:** Next.js 16 server actions and client components, React 19, TypeScript, Vitest, PostgreSQL/TencentDB, Supabase transition adapter, PBKDF2 domestic auth helpers.

## Global Constraints

- Require the currently signed-in actor; never accept account ID or email from the browser.
- Require the current password and the existing minimum password policy of 8 characters.
- Do not send SES, email, SMS, or reset-token messages for authenticated password changes.
- Compare and update against the expected old password hash inside one RPC transaction, using the existing `:auth_session` advisory lock.
- Revoke every unrevoked session for the identity, including the current browser session; clear `msh_session` only after a successful RPC result.
- Keep the email reset flow unchanged and do not deploy or apply migrations to production without a separate approval.
- Use `clock_timestamp()` in security-sensitive SQL and grant the RPC only to `service_role`.

---

## File Structure

- `lib/auth/repository.ts` — shared repository input types and the two new authenticated password-change methods.
- `lib/auth/repositories/postgres.ts` — direct PostgreSQL/TencentDB implementation of identity lookup and RPC invocation.
- `lib/auth/repositories/supabase.ts` — transition-adapter implementation of the identical repository contract.
- `supabase/migrations/202607270001_authenticated_password_change.sql` — forward-only Supabase/Postgres migration for `change_domestic_password`.
- `docs/deployment/generated/domestic-auth-schema.sql` — TencentDB bootstrap schema copy of the same RPC for fresh domestic environments.
- `lib/auth/service.ts` — current-password verification, password-policy enforcement, rehashing, and conditional update orchestration.
- `app/(auth)/actions.ts` — actor-derived server action, cookie expiry, redirect result, and Chinese error mapping.
- `components/auth/change-password-form.tsx` — client form state, accessibility labels, safe result display, and login redirect.
- `app/(workspace)/workspace/settings/page.tsx` — placement of the login-security card in the account settings page.
- `tests/unit/auth/domestic-auth-password-change-schema.test.ts` — migration and generated-schema contract checks.
- `tests/unit/auth/postgres-repository.test.ts` and `tests/unit/auth/domestic-repository.test.ts` — both repository adapter contracts.
- `tests/unit/auth/domestic-token-flow.test.ts` — domestic service behavior with a fake repository.
- `tests/unit/auth/password-recovery-pages.test.tsx` — client form behavior and server action calls.
- `tests/unit/workspace-settings-ui.test.ts` — settings-page integration assertion.

## Task 1: Define The Atomic Database Contract

**Files:**
- Create: `supabase/migrations/202607270001_authenticated_password_change.sql`
- Modify: `docs/deployment/generated/domestic-auth-schema.sql`
- Create: `tests/unit/auth/domestic-auth-password-change-schema.test.ts`

**Interfaces:**
- Consumes: `public.auth_identities`, `public.auth_sessions`, and the existing advisory-lock namespace `:auth_session`.
- Produces: `public.change_domestic_password(target_identity_id uuid, target_expected_password_hash text, target_password_hash text) returns boolean`.

- [x] **Step 1: Write the failing migration contract test**

```ts
const signature =
  "change_domestic_password(uuid, text, text)";

expect(migration).toContain("function public.change_domestic_password");
expect(functionSql).toContain(
  "pg_catalog.hashtextextended(target_identity_id::text || ':auth_session', 0)",
);
expect(functionSql).toContain("and password_hash = target_expected_password_hash");
expect(functionSql).toContain("and status = 'active'");
expect(functionSql).toContain("update public.auth_sessions");
expect(functionSql).toContain("and revoked_at is null");
expect(functionSql).toContain("set revoked_at = coalesce(revoked_at, clock_timestamp())");
expect(normalizedMigration).toContain(
  `revoke execute on function public.${signature} from public, anon, authenticated;`,
);
expect(normalizedMigration).toContain(
  `grant execute on function public.${signature} to service_role;`,
);
```

- [x] **Step 2: Run the new test to verify it fails**

Run: `pnpm vitest run tests/unit/auth/domestic-auth-password-change-schema.test.ts`

Expected: FAIL because the migration file and `change_domestic_password` definition do not exist.

- [x] **Step 3: Add the forward-only RPC migration**

Create a transaction-wrapped migration with this function body and exact argument order:

```sql
create or replace function public.change_domestic_password(
  target_identity_id uuid,
  target_expected_password_hash text,
  target_password_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed_identity_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_identity_id::text || ':auth_session', 0)
  );

  update public.auth_identities
  set password_hash = target_password_hash,
      password_reset_required = false
  where id = target_identity_id
    and status = 'active'
    and password_hash = target_expected_password_hash
  returning id into changed_identity_id;

  if changed_identity_id is null then
    return false;
  end if;

  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, clock_timestamp())
  where identity_id = changed_identity_id
    and revoked_at is null;

  return true;
end;
$$;
```

Wrap it in `begin;` / `commit;`, revoke `public`, `anon`, and `authenticated`, then grant only `service_role`, matching `202607110002_domestic_auth_release_gate_hardening.sql`.

- [x] **Step 4: Mirror the RPC in the TencentDB bootstrap schema**

Add the same function to `docs/deployment/generated/domestic-auth-schema.sql` immediately after `reset_domestic_password`, omitting `password_reset_required = false` only if that generated bootstrap schema does not define that column. Keep the conditional `id`, `status`, and expected-hash update plus the advisory lock and session revocation intact.

- [x] **Step 5: Run the migration contract test to verify it passes**

Run: `pnpm vitest run tests/unit/auth/domestic-auth-password-change-schema.test.ts`

Expected: PASS, including function signature, lock, expected-hash guard, session revocation, and service-role-only grants.

- [x] **Step 6: Commit the database contract**

```bash
git add \
  supabase/migrations/202607270001_authenticated_password_change.sql \
  docs/deployment/generated/domestic-auth-schema.sql \
  tests/unit/auth/domestic-auth-password-change-schema.test.ts
git commit -m "feat(auth): add atomic password change RPC"
```

## Task 2: Extend Both Authentication Repository Adapters

**Files:**
- Modify: `lib/auth/repository.ts`
- Modify: `lib/auth/repositories/postgres.ts`
- Modify: `lib/auth/repositories/supabase.ts`
- Modify: `tests/unit/auth/postgres-repository.test.ts`
- Modify: `tests/unit/auth/domestic-repository.test.ts`

**Interfaces:**
- Consumes: `public.change_domestic_password(uuid, text, text)` from Task 1.
- Produces:

```ts
type ChangePasswordInput = {
  identityId: string;
  expectedPasswordHash: string;
  passwordHash: string;
};

findIdentityById(identityId: string): Promise<DomesticIdentity | null>;
changePasswordAndRevokeSessions(input: ChangePasswordInput): Promise<boolean>;
```

- [x] **Step 1: Write failing Postgres and Supabase adapter tests**

Add tests asserting these exact calls:

```ts
await expect(
  postgresRepository.changePasswordAndRevokeSessions({
    identityId: "user-1",
    expectedPasswordHash: "old-hash",
    passwordHash: "new-hash",
  }),
).resolves.toBe(true);

expect(query).toHaveBeenCalledWith(
  expect.stringContaining("public.change_domestic_password($1, $2, $3)"),
  ["user-1", "old-hash", "new-hash"],
);

expect(serviceClientMock.rpc).toHaveBeenCalledWith(
  "change_domestic_password",
  {
    target_expected_password_hash: "old-hash",
    target_identity_id: "user-1",
    target_password_hash: "new-hash",
  },
);
```

Also add `findIdentityById("user-1")` tests that use bound `id` filters and return `DomesticIdentity | null` through the existing `toIdentity` mapper.

- [x] **Step 2: Run adapter tests to verify they fail**

Run: `pnpm vitest run tests/unit/auth/postgres-repository.test.ts tests/unit/auth/domestic-repository.test.ts`

Expected: FAIL because the interface and adapter methods do not exist.

- [x] **Step 3: Add shared repository types and implementations**

In `lib/auth/repository.ts`, export `ChangePasswordInput` and add both methods to `DomesticAuthRepository`. In `postgres.ts`, add a `findIdentityByIdSql` query with `where id = $1` and implement:

```ts
const result = await this.db.query<{ changed: boolean }>(
  "select public.change_domestic_password($1, $2, $3) as changed",
  [input.identityId, input.expectedPasswordHash, input.passwordHash],
);
return result.rows[0]?.changed === true;
```

Wrap the direct-Postgres methods in `runPostgresOperation` using distinct operation names `auth_identity_lookup` and `auth_password_change`.

In `supabase.ts`, make the existing private `findIdentityById` public to satisfy the shared contract. Add an RPC method returning `data === true`; map database errors to `password_change_failed:${error.message}`.

- [x] **Step 4: Run adapter tests to verify they pass**

Run: `pnpm vitest run tests/unit/auth/postgres-repository.test.ts tests/unit/auth/domestic-repository.test.ts`

Expected: PASS, including the `false` response path and adapter error mapping.

- [x] **Step 5: Commit the repository boundary**

```bash
git add \
  lib/auth/repository.ts \
  lib/auth/repositories/postgres.ts \
  lib/auth/repositories/supabase.ts \
  tests/unit/auth/postgres-repository.test.ts \
  tests/unit/auth/domestic-repository.test.ts
git commit -m "feat(auth): expose password change repositories"
```

## Task 3: Implement The Authenticated Service And Server Action

**Files:**
- Modify: `lib/auth/service.ts`
- Modify: `app/(auth)/actions.ts`
- Modify: `tests/unit/auth/domestic-token-flow.test.ts`
- Create: `tests/unit/auth/change-password-action.test.ts`

**Interfaces:**
- Consumes: `DomesticAuthRepository.findIdentityById` and `changePasswordAndRevokeSessions` from Task 2; `requireRequestActor`; `createExpiredSessionCookie`.
- Produces:

```ts
changePasswordForAuthenticatedIdentity(input: {
  identityId: string;
  currentPassword: string;
  newPassword: string;
  repository?: DomesticAuthRepository;
}): Promise<void>;

changePasswordAction(input: {
  currentPassword: string;
  newPassword: string;
  confirm: string;
}): Promise<AuthActionState>;
```

- [x] **Step 1: Write failing service tests with a fake repository**

Use a real `createPasswordHash("Current-Password-Aa1!")` in the fake identity. Cover success, wrong current password, disabled identity, minimum-length failure, identical current/new password, and stale expected-hash rejection:

```ts
await changePasswordForAuthenticatedIdentity({
  identityId: "user-1",
  currentPassword: "Current-Password-Aa1!",
  newPassword: "New-Password-Aa1!",
  repository,
});

expect(repository.changePasswordAndRevokeSessions).toHaveBeenCalledWith(
  expect.objectContaining({
    expectedPasswordHash: oldHash,
    identityId: "user-1",
  }),
);
```

For a false repository result, expect rejection with `current_password_invalid`.

- [x] **Step 2: Write failing server-action tests**

Mock `requireRequestActor`, `changePasswordForAuthenticatedIdentity`, `cookies`, and `createExpiredSessionCookie`. Assert that a confirmation mismatch does not invoke either the actor lookup or service, and a successful action invokes the service with the actor ID then writes the expired `msh_session` cookie:

```ts
expect(cookieStore.set).toHaveBeenCalledWith(
  "msh_session",
  "",
  expect.objectContaining({ maxAge: 0 }),
);
expect(result).toEqual({
  message: "密码已更新，请使用新密码重新登录。",
  ok: true,
  redirectTo: "/login?password=changed",
});
```

- [x] **Step 3: Run service and action tests to verify they fail**

Run: `pnpm vitest run tests/unit/auth/domestic-token-flow.test.ts tests/unit/auth/change-password-action.test.ts`

Expected: FAIL because the authenticated change-password service and action are absent.

- [x] **Step 4: Implement service and action with fixed error semantics**

Add the service sequence below without emailing or logging password data:

```ts
const identity = await repository.findIdentityById(input.identityId);
if (!identity) throw new Error("invalid_credentials");
if (identity.status !== "active") throw new Error("account_disabled");
if (!(await verifyPassword(input.currentPassword, identity.passwordHash))) {
  throw new Error("current_password_invalid");
}
assertPasswordPolicy(input.newPassword);
if (await verifyPassword(input.newPassword, identity.passwordHash)) {
  throw new Error("new_password_matches_current");
}
const passwordHash = await createPasswordHash(input.newPassword);
const changed = await repository.changePasswordAndRevokeSessions({
  expectedPasswordHash: identity.passwordHash,
  identityId: identity.id,
  passwordHash,
});
if (!changed) throw new Error("current_password_invalid");
```

In `changePasswordAction`, check confirmation first, obtain `actor` only after that check, call the service with `actor.id`, and call `cookieStore.set(createExpiredSessionCookie())` only after the service resolves. Extend `toAuthActionState` with exactly these messages:

```ts
if (message === "current_password_invalid") {
  return { message: "当前密码不正确，请重试。", ok: false };
}
if (message === "new_password_matches_current") {
  return { message: "新密码不能与当前密码相同。", ok: false };
}
```

- [x] **Step 5: Run service and action tests to verify they pass**

Run: `pnpm vitest run tests/unit/auth/domestic-token-flow.test.ts tests/unit/auth/change-password-action.test.ts`

Expected: PASS for all success and failure paths, with no email helper invocation.

- [x] **Step 6: Commit service and action behavior**

```bash
git add \
  lib/auth/service.ts \
  app/'(auth)'/actions.ts \
  tests/unit/auth/domestic-token-flow.test.ts \
  tests/unit/auth/change-password-action.test.ts
git commit -m "feat(auth): change password for signed-in users"
```

## Task 4: Add The Account-Settings Security Form

**Files:**
- Create: `components/auth/change-password-form.tsx`
- Modify: `app/(workspace)/workspace/settings/page.tsx`
- Modify: `tests/unit/auth/password-recovery-pages.test.tsx`
- Modify: `tests/unit/workspace-settings-ui.test.ts`

**Interfaces:**
- Consumes: `changePasswordAction({ currentPassword, newPassword, confirm })` from Task 3.
- Produces: An accessible `ChangePasswordForm` rendered in the `登录安全` settings card.

- [x] **Step 1: Write failing component and settings-page tests**

Extend the existing action mock to include `changePasswordAction`. Add a test with these interactions:

```tsx
render(<ChangePasswordForm />);
fireEvent.change(screen.getByLabelText("当前密码"), {
  target: { value: "Current-Password-Aa1!" },
});
fireEvent.change(screen.getByLabelText("新密码"), {
  target: { value: "New-Password-Aa1!" },
});
fireEvent.change(screen.getByLabelText("确认新密码"), {
  target: { value: "Different-Password-Aa1!" },
});
fireEvent.click(screen.getByRole("button", { name: "更新登录密码" }));

expect(actionMocks.changePasswordAction).not.toHaveBeenCalled();
expect(screen.getByText("两次输入的新密码不一致。")).toBeInTheDocument();
```

Add the matching-value path and assert the action receives only `{ currentPassword, newPassword, confirm }`, the submit button shows `正在更新...`, and a successful result calls `window.location.assign("/login?password=changed")`.

In `workspace-settings-ui.test.ts`, assert the source includes `登录安全`, `更新登录密码`, and `修改后将退出所有设备`.

- [x] **Step 2: Run UI tests to verify they fail**

Run: `pnpm vitest run tests/unit/auth/password-recovery-pages.test.tsx tests/unit/workspace-settings-ui.test.ts`

Expected: FAIL because the component and settings card do not exist.

- [x] **Step 3: Implement `ChangePasswordForm`**

Follow the existing `ResetPasswordPage` client-form pattern: local state for all three password fields, `FormEvent<HTMLFormElement>`, `pending`, and `message`. Use `type="password"`, `autoComplete="current-password"` for the current field, `autoComplete="new-password"` for both new fields, and `minLength={8}` on both new fields.

On submit, first compare `newPassword` and `confirm`; then call:

```ts
const result = await changePasswordAction({
  confirm,
  currentPassword,
  newPassword,
});
```

Show `result.message` when `ok` is false. On success, call `window.location.assign(result.redirectTo ?? "/login?password=changed")`. Never write a password value to `message`, URL, or local storage.

- [x] **Step 4: Render the security card in settings**

Import `ChangePasswordForm` into the server settings page and add this card after the account-identifier card:

```tsx
<Card className="settings-card">
  <p className="application-label">登录安全</p>
  <p className="auth-message">修改后将退出所有设备，并需要使用新密码重新登录。</p>
  <ChangePasswordForm />
</Card>
```

- [x] **Step 5: Run UI tests to verify they pass**

Run: `pnpm vitest run tests/unit/auth/password-recovery-pages.test.tsx tests/unit/workspace-settings-ui.test.ts`

Expected: PASS for mismatch, pending, action input, redirect, safe message display, and card placement.

- [x] **Step 6: Commit the account-settings UI**

```bash
git add \
  components/auth/change-password-form.tsx \
  app/'(workspace)'/workspace/settings/page.tsx \
  tests/unit/auth/password-recovery-pages.test.tsx \
  tests/unit/workspace-settings-ui.test.ts
git commit -m "feat(settings): add login password change form"
```

## Task 5: Verify The Complete Change And Prepare Review Evidence

**Files:**
- Modify: `docs/superpowers/plans/2026-07-27-account-password-change.md` only to check off completed steps; do not alter scope.

**Interfaces:**
- Consumes: all completed tasks.
- Produces: a verified local commit series ready for code review; it does not produce a production deployment.

- [x] **Step 1: Run focused auth and settings suites**

Run:

```bash
pnpm vitest run \
  tests/unit/auth/domestic-auth-password-change-schema.test.ts \
  tests/unit/auth/postgres-repository.test.ts \
  tests/unit/auth/domestic-repository.test.ts \
  tests/unit/auth/domestic-token-flow.test.ts \
  tests/unit/auth/change-password-action.test.ts \
  tests/unit/auth/password-recovery-pages.test.tsx \
  tests/unit/workspace-settings-ui.test.ts
```

Expected: all focused tests PASS.

- [x] **Step 2: Run the repository quality gates**

Run:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
git diff --check
git status --short
```

Expected: every command exits successfully and `git status --short` contains no uncommitted implementation changes.

- [x] **Step 3: Audit the security-critical diff**

Run:

```bash
git log --oneline HEAD~4..HEAD
git diff HEAD~4..HEAD -- \
  app/'(auth)'/actions.ts \
  components/auth/change-password-form.tsx \
  lib/auth/service.ts \
  lib/auth/repository.ts \
  lib/auth/repositories/postgres.ts \
  lib/auth/repositories/supabase.ts \
  supabase/migrations/202607270001_authenticated_password_change.sql
```

Review that no plaintext password enters logs, redirects, or persistence; `service_role` remains the only SQL executor; the expected-hash condition and all-session revocation remain in one RPC; and the action expires the cookie only on success.

- [x] **Step 4: Record completion and commit the plan checklist**

```bash
git add docs/superpowers/plans/2026-07-27-account-password-change.md
git commit -m "docs(auth): record password change verification"
```

- [ ] **Step 5: Request review before any domestic release**

Provide the local test, typecheck, lint, build, and diff-review results. State explicitly that no migration has been applied and no production service has been deployed. Ask for separate approval before any non-production migration rehearsal or production release.

## Self-Review

### Spec Coverage

- Current password verification, the existing eight-character policy, and same-password rejection are implemented in Task 3.
- The account-settings card, all-device sign-out explanation, field accessibility, pending behavior, and redirect are implemented in Task 4.
- The atomic expected-hash update, advisory lock, all-session revocation, and service-role grants are implemented and tested in Task 1.
- Both database adapters and their shared contract are implemented and tested in Task 2.
- No email is used, the existing reset flow is unchanged, local verification is complete, and release remains separately approved in Tasks 3 and 5.

### Placeholder Scan

The plan contains no unresolved placeholder markers, deferred implementation text, or undefined function names. Every new function, RPC, method, error code, and file path is defined in a task before later tasks consume it.

### Type Consistency

- The RPC argument order is consistently `(identityId, expectedPasswordHash, passwordHash)` and the Supabase keys are `target_identity_id`, `target_expected_password_hash`, and `target_password_hash`.
- `changePasswordForAuthenticatedIdentity` accepts `currentPassword` and `newPassword`; `changePasswordAction` accepts those fields plus `confirm`.
- Repository operations return `boolean`; `false` consistently maps to `current_password_invalid`.
