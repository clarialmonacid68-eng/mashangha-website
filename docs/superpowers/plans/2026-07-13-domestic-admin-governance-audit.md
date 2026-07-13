# Domestic Admin Governance And Audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Move all remaining admin governance, risk and audit runtime paths behind backend-neutral repositories with PostgreSQL transaction guarantees.

**Architecture:** Keep common user/risk/audit read models in `AdminRepository`, while demand, developer and order governance remain owned by their existing domain repositories. PostgreSQL mutations validate the explicit administrator, lock targets, update state and write audit records in one transaction; Supabase adapters preserve transition behavior.

**Tech Stack:** TypeScript, Next.js, native `pg`, Supabase transition adapters, PostgreSQL 17, Vitest, Docker.

## Global Constraints

- Every admin repository method receives and validates an explicit `adminId`.
- Never allow an administrator to suspend themself.
- Never allow suspension to leave zero active administrators.
- State mutation and audit insertion are atomic in PostgreSQL.
- Payment manual review is audit-only and cannot modify payment, refund or profit-share rows.
- Admin lists use explicit columns, parameterized filters and fixed limits.
- Existing product, dispute and finance repositories remain authoritative.
- No production connection, deployment, backend switch or remote push.

---

### Task 1: Admin Core Contract, Services And Supabase Adapter

**Files:** Create `lib/domain/admin/repository.ts`, `lib/domain/admin/repositories/supabase.ts`; refactor `lib/domain/admin/queries.ts`, `lib/domain/admin/governance.ts`; add `tests/unit/admin/repository-service.test.ts`; update existing admin query/governance tests.

**Interfaces:** Produce `AdminRepository` methods `listUsers`, `getUserDetail`, `listUserDemands`, `listUserOrders`, `listAuditLogs`, `listSuspendedProfiles`, `listAbnormalPayments`, `setUserSuspension`, `recordPaymentReview`, `writeAudit`, plus `getAdminRepository()`.

- [x] Write RED service tests proving filter normalization, explicit `adminId`, note validation, user suspension and payment review delegation.
- [x] Run `pnpm exec vitest run tests/unit/admin/repository-service.test.ts`; expect missing contract and signatures.
- [x] Define explicit admin read types and filter types without leaking Supabase generated types to pages.
- [x] Move current common user/risk/audit queries and mutations into `SupabaseAdminRepository`, retaining list limits and transition behavior.
- [x] Refactor `admin/queries.ts` and common `admin/governance.ts` methods into backend-neutral service functions with optional repository injection.
- [x] Add `DATA_BACKEND` factory selection and production PostgreSQL guard.
- [x] Run admin service tests and `DATA_BACKEND=supabase pnpm typecheck`; expect PASS.
- [x] Commit `refactor(admin): extract governance repository`.

### Task 2: PostgreSQL Admin Core And Security Audit

**Files:** Create `lib/domain/admin/errors.ts`, `lib/domain/admin/repositories/postgres.ts`, `tests/unit/admin/postgres-repository.test.ts`; modify `lib/security/audit.ts`; modify user/risk/audit pages and source tests.

**Interfaces:** Produce `PostgresAdminRepository` and Supabase-free `/admin/users`, `/admin/users/[id]`, `/admin/risk`, `/admin/audit`, and `writeAuditLog`.

- [x] Write RED SQL tests for bounded user/read models, escaped filters, admin verification, self-suspension rejection, last-active-admin protection and audit atomicity.
- [x] Add RED tests proving payment manual review checks `failed`/`closed` state and performs no payment update, refund insert or profit-share insert.
- [x] Run `pnpm exec vitest run tests/unit/admin/postgres-repository.test.ts`; expect missing implementation.
- [x] Implement stable `admin_*` error mapping and explicit row normalization for bigint/timestamps/nested roles/developer profiles.
- [x] Implement PostgreSQL reads with explicit columns and admin checks.
- [x] Implement user suspension transaction with admin-set locking, self guard, last-active-admin guard and audit insertion.
- [x] Implement audit-only abnormal payment review and standalone audit writing with administrator validation.
- [x] Write RED source tests rejecting `createServiceClient`, Supabase imports and `.from()` in four core pages and `lib/security/audit.ts`.
- [x] Switch core pages and `writeAuditLog` to admin services/repository using `admin.id`.
- [x] Run targeted admin/auth tests, lint and typecheck; expect PASS.
- [x] Commit `feat(admin): add PostgreSQL governance core`.

### Task 3: Domain-Owned Demand, Developer And Order Governance

**Files:** Modify demand/developer/order repository contracts, Supabase adapters, PostgreSQL adapters and services; add focused repository tests.

**Interfaces:** Add `DemandRepository.listAdmin/reviewAdmin/setAdminSuspended`, `DeveloperRepository.listAdmin/reviewAdmin`, and `OrderRepository.listAdmin/setAdminFrozen`.

- [x] Write RED contract/service tests for explicit admin delegation and trimmed decision/note validation.
- [x] Write RED PostgreSQL SQL tests for admin verification, target locks, valid review states, explicit list columns and atomic audit insertion.
- [x] Run focused demand/developer/order tests; expect missing methods.
- [x] Implement Supabase transition methods using current admin query/governance behavior.
- [x] Implement PostgreSQL demand review/suspension, developer review and order freeze transactions with audit rows.
- [x] Use `AdminRepository.listAuditLogs(adminId, { entityType: "developer_profile", limit: 100 })` for developer review note context.
- [x] Run focused domain tests, lint and typecheck; expect PASS.
- [x] Commit `feat(admin): migrate domain governance`.

### Task 4: Remaining Admin Runtime Cutover

**Files:** Modify `app/admin/demands/page.tsx`, `app/admin/developers/page.tsx`, `app/admin/orders/page.tsx`; refactor obsolete functions from `lib/domain/admin/queries.ts` and `governance.ts`; add `tests/unit/admin/postgres-entrypoints.test.ts`; update affected source tests.

**Interfaces:** Produce seven remaining admin routes with no direct Supabase data access; preserve FinanceRepository refund flow.

- [x] Write RED source tests requiring domain services and rejecting `createServiceClient`, Supabase imports and direct table access in all seven routes.
- [x] Run source tests; expect demand/developer/order page failures.
- [x] Switch demand page to demand admin service methods with `admin.id`.
- [x] Switch developer page to developer admin service plus `AdminRepository` audit list.
- [x] Switch order page to order admin service while retaining `executeOrderRefund` and `MockPaymentProvider` closed-funds behavior.
- [x] Remove obsolete Supabase-shaped admin query/governance exports and update tests.
- [x] Run all admin/auth/domain tests and typecheck; expect PASS.
- [x] Commit `refactor(admin): switch remaining runtime`.

### Task 5: PostgreSQL Rehearsal And Handoff

**Files:** Create `tests/integration/admin/postgres-governance-workflow.test.ts`, `scripts/run-domestic-admin-rehearsal.mjs`, runbook and handoff; modify `package.json` and this checklist.

**Interfaces:** Produce `pnpm run db:domestic:rehearse-admin` using a disposable PostgreSQL 17 database and application role.

- [x] Add a loopback-only integration test for database `/mshcode_domestic_admin_test` with no URL query string.
- [x] Create two administrators, a normal user, developer, demand, order and historical abnormal payment fixture.
- [x] Verify non-admin denial, self-suspension denial and last-active-admin protection.
- [x] Verify normal user suspension/resume, demand review/suspension, developer review and order freeze each produce atomic audit rows.
- [x] Verify payment manual review changes only audit count and leaves stable payment fields, refunds and profit shares unchanged.
- [x] Add the pinned PostgreSQL 17 rehearsal command with migration/application roles and automatic cleanup.
- [x] Document execution, expected output, rollback boundaries, remaining COS/SES work and production prohibition.
- [x] Run lint, typecheck, full tests, build, admin rehearsal and `git diff --check`; record exact counts.
- [x] Mark all checklist items complete and commit `test(admin): rehearse PostgreSQL governance`.

## Plan Self-Review

- All seven remaining direct-Supabase admin routes are covered.
- Common admin read models stay separate from domain-owned moderation transactions.
- Administrator verification and audit atomicity are tested at SQL and real PostgreSQL levels.
- Self-suspension and last-active-admin protections are explicit.
- Payment review remains read/audit-only and all real funds routes stay closed.
