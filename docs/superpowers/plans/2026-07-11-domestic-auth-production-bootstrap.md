# Domestic Auth Production Bootstrap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add and apply an additive Supabase production bootstrap for domestic email/password Auth without interrupting the currently deployed Supabase Auth application.

**Architecture:** A first-stage migration creates the domestic Auth tables, service-role-only RPCs, and placeholder identities for existing Supabase users. It deliberately leaves `profiles.id -> auth.users.id` unchanged, so the live application remains compatible until a later coordinated application/FK cutover.

**Tech Stack:** PostgreSQL 15, Supabase/PostgREST, Vitest, Supabase CLI.

## Global Constraints

- Do not deploy new application code in this task.
- Do not change the production `profiles_id_fkey` in this task.
- Do not touch real payment configuration or funds.
- Never store or print raw email tokens, passwords, service keys, or CLI access tokens.
- All domestic Auth tables and RPCs must be inaccessible to `public`, `anon`, and `authenticated`; the server-side `service_role` is the only non-owner application caller.
- Existing Supabase users must be marked `password_reset_required` until the verified reset RPC stores a new password hash.
- Do not use `supabase db push` until the pre-existing production migration-history gap has been reconciled separately.

---

### Task 1: Add the additive bootstrap migration

**Files:**
- Create: `supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql`
- Create: `tests/unit/auth/domestic-auth-supabase-bootstrap.test.ts`

**Interfaces:**
- Consumes: existing `auth.users`, `public.profiles`, and `public.user_roles` production tables.
- Produces: `public.auth_identities`, `public.auth_email_tokens`, `public.auth_sessions`, and the RPC signatures consumed by `SupabaseTransitionDomesticAuthRepository`.

- [ ] **Step 1: Write the failing migration contract test**

Assert that the migration exists, is transactional, defines the three tables, backfills only users with profiles, hardens the six repository RPCs, and contains no `alter table public.profiles` statement.

- [ ] **Step 2: Run the test to verify RED**

Run: `corepack pnpm exec vitest run tests/unit/auth/domestic-auth-supabase-bootstrap.test.ts`

Expected: FAIL because `202607110001_domestic_auth_supabase_bootstrap.sql` does not exist.

- [ ] **Step 3: Implement the additive migration**

Create tables/indexes/functions using idempotent DDL. Abort clearly when a profile-backed user lacks an email. Backfill existing Supabase users with matching UUIDs, a non-login placeholder PBKDF2 hash, and `password_reset_required = true`; then assert every profile has a matching domestic identity. Explicitly revoke table and function access from client roles and grant required access to `service_role`.

- [ ] **Step 4: Run focused and existing migration tests**

Run:

```bash
corepack pnpm exec vitest run \
  tests/unit/auth/domestic-auth-supabase-bootstrap.test.ts \
  tests/unit/auth/domestic-auth-supabase-migration.test.ts
```

Expected: both files pass.

### Task 2: Verify on disposable PostgreSQL

**Files:**
- No production-code changes.

**Interfaces:**
- Consumes: the versioned bootstrap migration and Supabase-like local fixture.
- Produces: evidence that SQL executes, preserves the current profile FK, backfills identities, and enforces ACLs.

- [ ] **Step 1: Start the disposable database**

Run the existing `docker-compose.domestic-auth-dry-run.yml` environment and wait for PostgreSQL readiness.

- [ ] **Step 2: Apply the bootstrap migration to the fixture**

Run `psql -v ON_ERROR_STOP=1 -f supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql` inside the disposable database.

- [ ] **Step 3: Verify schema, data, FK, and privileges**

Check that all three tables and six RPCs exist, fixture users are backfilled with reset required, `profiles_id_fkey` still targets `auth.users`, and client roles have no direct table/RPC access while `service_role` does.

- [ ] **Step 4: Re-run the migration**

Apply it a second time and verify unchanged counts and unchanged identity `updated_at` values.

### Task 3: Apply and read back production

**Files:**
- No additional code changes.

**Interfaces:**
- Consumes: the linked `mshcode-production` Supabase project and verified migration.
- Produces: an additive production Auth foundation, without application or FK cutover.

- [ ] **Step 1: Run production preflight**

Verify project ref, current user/profile counts, duplicate normalized emails, null-email profiles, current FK target, and absence/presence of domestic Auth objects. Stop without writing if any profile lacks a user/email or normalized emails are duplicated.

- [ ] **Step 2: Apply only the bootstrap SQL**

Use `supabase db query --linked --file` instead of `supabase db push`, because production migration history is not synchronized with the local migration directory.

- [ ] **Step 3: Verify production readback**

Verify object existence, identity/profile count parity, unchanged `profiles_id_fkey`, and exact table/function privileges.

- [ ] **Step 4: Remove temporary CLI authorization**

Log out the temporary Supabase CLI session after all readback checks pass.
