# Domestic Auth Production Cutover Package Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and verify a reversible production package that switches `public.profiles(id)` from Supabase `auth.users(id)` to domestic `public.auth_identities(id)` without deploying the application or touching production in this task.

**Architecture:** Keep the already-applied additive Auth bootstrap unchanged. Add one focused, idempotent forward migration for the profile foreign key, harden the existing conservative rollback, and provide an operator checklist that applies Actor RPC migrations before application deployment. Exercise the forward migration, domestic registration transaction, and rollback against a disposable Supabase-like PostgreSQL fixture.

**Tech Stack:** PostgreSQL 15+, Supabase-compatible roles and schemas, Vitest 4, Docker Compose, Next.js 16 repository tooling.

## Global Constraints

- Do not connect to or modify the production database in this task.
- Do not deploy application code in this task.
- Do not delete or rewrite `auth.users`, `profiles`, `user_roles`, business rows, or existing UUID values.
- Do not copy Supabase password hashes. Existing bootstrap identities remain password-reset-required until the verified reset flow runs.
- Do not introduce phone/SMS authentication or phone-based recovery.
- Keep real payment, refund, settlement, custody, and profit sharing disabled.
- Forward and rollback scripts must be transactional, rerunnable, and fail closed on an unexpected foreign-key target or orphaned user rows.
- Do not commit database URLs, service-role keys, email credentials, passwords, raw email tokens, or raw Session tokens.

---

### Task 1: Define the Cutover SQL Contract

**Files:**
- Create: `tests/unit/auth/domestic-auth-production-cutover.test.ts`
- Create: `tests/integration/auth/production-cutover.test.ts`

**Interfaces:**
- Consumes: the proposed forward migration path and existing rollback script path.
- Produces: source-level safety requirements that the SQL implementation must satisfy.

- [ ] **Step 1: Write the failing contract test**

Create a Vitest file that reads:

```ts
const forwardPath = "supabase/migrations/202607110002_domestic_auth_profiles_cutover.sql";
const rollbackPath = "docs/deployment/generated/domestic-auth-cutover-rollback.sql";
```

The test must require the forward migration to:

- use `begin` and `commit`;
- lock `public.profiles` before the constraint change;
- reject missing domestic identities and an unexpected current FK target;
- drop only `profiles_id_fkey` and point it to `public.auth_identities(id)`;
- verify the resulting FK target;
- never delete `auth.users`, `profiles`, `user_roles`, or business rows.

The test must require the rollback to:

- use `begin` and `commit`;
- reject profiles/domestic identities that cannot map back to `auth.users`;
- point only `profiles_id_fkey` back to `auth.users(id)`;
- never delete domestic Auth tables or rows.

- [ ] **Step 2: Run the test and verify RED**

Run:

```bash
corepack pnpm exec vitest run tests/unit/auth/domestic-auth-production-cutover.test.ts
```

Expected: FAIL because `202607110002_domestic_auth_profiles_cutover.sql` does not exist.

### Task 2: Implement Forward and Rollback SQL

**Files:**
- Create: `supabase/migrations/202607110002_domestic_auth_profiles_cutover.sql`
- Modify: `docs/deployment/generated/domestic-auth-cutover-rollback.sql`
- Test: `tests/unit/auth/domestic-auth-production-cutover.test.ts`

**Interfaces:**
- Consumes: `public.auth_identities` and existing profile UUID parity established by `202607110001_domestic_auth_supabase_bootstrap.sql`.
- Produces: idempotent forward and rollback operations for `profiles_id_fkey`.

- [ ] **Step 1: Implement the minimal forward migration**

The transaction must:

1. Confirm `public.profiles`, `public.auth_identities`, `public.auth_email_tokens`, and `public.auth_sessions` exist.
2. Lock `public.profiles` with `share row exclusive` mode.
3. Reject profiles without a domestic identity.
4. Reject non-lowercase or duplicate domestic emails.
5. Accept only these current states: no `profiles_id_fkey`, a FK to `auth.users`, or a FK already pointing to `public.auth_identities`.
6. Replace only `profiles_id_fkey` when needed.
7. Verify the final referenced table is `public.auth_identities`.

- [ ] **Step 2: Harden the rollback**

The rollback must use the same lock and current-target checks, abort when any profile or domestic profile identity lacks a matching `auth.users` row, and preserve every domestic Auth table and row.

- [ ] **Step 3: Run the contract test and verify GREEN**

Run:

```bash
corepack pnpm exec vitest run \
  tests/unit/auth/domestic-auth-production-cutover.test.ts \
  tests/unit/auth/domestic-auth-supabase-bootstrap.test.ts
```

Expected: both files pass.

### Task 3: Add the Production Operator Checklist

**Files:**
- Create: `docs/deployment/domestic-auth-production-cutover-checklist.md`

**Interfaces:**
- Consumes: the bootstrap migration, Actor RPC migrations, forward FK migration, rollback script, and current application release.
- Produces: an explicit human-approved sequence for the later production change window.

- [ ] **Step 1: Document the release order**

The checklist must require:

1. Freeze registration/login/profile/role writes.
2. Capture a database backup and confirm a named restore owner and target recovery time.
3. Run read-only counts, duplicate-email checks, orphan checks, current FK target checks, and RPC privilege checks.
4. Apply `202607100001_domestic_actor_marketplace.sql` and `202607100002_domestic_actor_orders.sql` before the FK switch.
5. Apply `202607110002_domestic_auth_profiles_cutover.sql` only after preflight passes.
6. Deploy the domestic-session application with `DATA_BACKEND=supabase` for this transition stage.
7. Smoke registration, email verification, existing-user password reset, login/logout, customer demand/quote/order, developer delivery, and admin review.
8. Keep payment execution disabled and verify no real-fund call-to-action appears.
9. Roll back the application first, then run the FK rollback only when its safety checks pass.

- [ ] **Step 2: Add stop conditions**

Stop on any count mismatch, unexpected FK target, missing Actor RPC, client-role RPC grant, email delivery failure, inability to restore backup, or domestic-only user created after the rollback boundary.

### Task 4: Exercise the Package on Disposable PostgreSQL

**Files:**
- No production code changes.

**Interfaces:**
- Consumes: local fixture, Auth bootstrap migration, forward migration, rollback script.
- Produces: reproducible evidence that cutover enables domestic registration and rollback restores the old FK without data loss.

- [ ] **Step 1: Start a disposable PostgreSQL database**

Use a fresh PostgreSQL container/network and apply `domestic-auth-local-fixture.sql`, then the additive bootstrap migration. Do not reuse production credentials or URLs.

- [ ] **Step 2: Apply the forward migration twice**

Expected after both runs:

- `profiles_id_fkey` references `public.auth_identities`;
- existing profile/role counts are unchanged;
- no duplicate constraints are created.

- [ ] **Step 3: Exercise registration atomically**

Inside a transaction, call `create_domestic_identity_with_customer_role(...)` with an `.invalid` email and synthetic UUID. Verify one identity, one profile, one customer role, and one unconsumed verification token are created, then roll the test transaction back.

- [ ] **Step 4: Apply the rollback twice**

Expected after both runs:

- `profiles_id_fkey` references `auth.users`;
- existing profile/role counts remain unchanged;
- domestic Auth tables remain present.

- [ ] **Step 5: Exercise malformed catalog states and concurrent registration**

Run the dedicated integration test with a loopback-only
`CUTOVER_TEST_DATABASE_URL` whose database name is exactly
`mshcode_cutover_test`. It must reject competing profile-id FKs and a
`profiles_id_fkey` bound to the wrong column, rerun after removal of
`auth.users`, and complete a concurrent parent-before-child registration
without PostgreSQL deadlock `40P01`.

- [ ] **Step 6: Record exact commands and results**

Add the evidence to an integration handoff under `docs/agent-handoffs/` without including secrets or raw tokens.

### Task 5: Verify and Review

**Files:**
- Create: `docs/agent-handoffs/2026-07-11-codex-domestic-auth-production-cutover-package.md`

**Interfaces:**
- Consumes: all Task 1-4 artifacts.
- Produces: final local acceptance evidence and remaining production gates.

- [ ] **Step 1: Run focused verification**

```bash
corepack pnpm exec vitest run \
  tests/unit/auth/domestic-auth-production-cutover.test.ts \
  tests/unit/auth/domestic-auth-supabase-bootstrap.test.ts \
  tests/unit/auth/domestic-auth-supabase-migration.test.ts
```

- [ ] **Step 2: Run repository verification**

```bash
DATA_BACKEND=supabase corepack pnpm lint
DATA_BACKEND=supabase corepack pnpm typecheck
DATA_BACKEND=supabase corepack pnpm test
DATA_BACKEND=supabase corepack pnpm build
```

- [ ] **Step 3: Request independent review**

Review for destructive SQL, rerun behavior, rollback feasibility, privilege drift, data-loss paths, and inconsistency with the deployed domestic-session application.

- [ ] **Step 4: Commit the verified package**

Stage only the plan, tests, migration, rollback, checklist, and handoff. Confirm no credentials, archives, or unrelated files are included.
