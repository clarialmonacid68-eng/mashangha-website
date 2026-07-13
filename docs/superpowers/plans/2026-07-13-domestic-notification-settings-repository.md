# Domestic Notification And Settings Repository Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move active in-app notification reads and best-effort writes behind a backend-neutral repository while removing obsolete Supabase settings queries.

**Architecture:** Extend the existing notification contract with recipient-scoped reads, split Supabase and PostgreSQL adapters, and select them through `DATA_BACKEND`. Business mutations continue to commit before notification delivery; notification factory or write failures are logged and swallowed so they cannot reverse successful business work.

**Tech Stack:** TypeScript, Next.js, native `pg`, Supabase transition adapter, PostgreSQL 17, Vitest, Docker.

## Global Constraints

- Every notification read must be scoped to the explicit recipient actor.
- Deduplicate by `(recipient_id, event_key)` without replacing the original notification.
- Reject missing or suspended recipients; system events use a null actor.
- Notification failures must not roll back or surface as failures for completed business mutations.
- Do not add read-state mutation, notification preferences, queues or Outbox infrastructure.
- Settings remain domestic Actor plus secure Cookie only; do not create a settings table.
- Do not enable payment, refund or profit-share execution.
- No production connection, deployment, backend switch or remote push.

---

### Task 1: Repository Contract And Supabase Transition Adapter

**Files:** Modify `lib/notifications/types.ts`, `lib/notifications/repository.ts`, `lib/domain/notifications/queries.ts`, notification unit tests; create `lib/notifications/repositories/supabase.ts` and `tests/unit/notifications/repository-service.test.ts`.

**Interfaces:** Produces `NotificationRepository.listForRecipient(recipientId, limit?)`, `createNotificationRepository()` and backend-neutral `listWorkspaceNotifications(actorId, repository?)`.

- [x] Write RED tests with a fake repository proving workspace reads delegate explicit actor ID and limit 50.
- [x] Add RED tests proving the best-effort helper swallows and logs repository factory and write failures.
- [x] Run `DATA_BACKEND=supabase pnpm exec vitest run tests/unit/notifications/repository-service.test.ts tests/unit/notifications/queries.test.ts tests/unit/notifications/service.test.ts`; expect missing contract/signature failures.
- [x] Add `listForRecipient(recipientId: string, limit?: number): Promise<InAppNotification[]>` to `NotificationRepository`.
- [x] Move Supabase row mapping and queries to `lib/notifications/repositories/supabase.ts`; retain `(recipient_id,event_key)` deduplication and add explicit recipient, columns, descending date and maximum-50 filters.
- [x] Keep `lib/notifications/repository.ts` responsible for factory selection, compatibility export and best-effort helper; put factory creation inside the helper error boundary.
- [x] Refactor `listWorkspaceNotifications(actorId, repository = createNotificationRepository())` to call `repository.listForRecipient(actorId, 50)`.
- [x] Run notification tests and `DATA_BACKEND=supabase pnpm typecheck`; expect PASS.
- [x] Commit `refactor(notifications): extract repository contract`.

### Task 2: PostgreSQL Notification Repository

**Files:** Create `lib/notifications/errors.ts`, `lib/notifications/repositories/postgres.ts`, `tests/unit/notifications/postgres-repository.test.ts`; modify factory wiring.

**Interfaces:** Produces `PostgresNotificationRepository` with idempotent create and recipient-scoped list methods using the existing PostgreSQL pool.

- [x] Write RED SQL tests requiring `where recipient_id=$1`, parameterized limit 50, explicit safe columns and `on conflict (recipient_id,event_key) do nothing`.
- [x] Add RED tests for missing/suspended recipient rejection, non-null actor validation, JSON parameterization and conflict returning the original row without update.
- [x] Run `pnpm exec vitest run tests/unit/notifications/postgres-repository.test.ts`; expect missing implementation.
- [x] Add stable errors `notification_recipient_unavailable`, `notification_actor_unavailable`, `notification_not_found`, `notification_database_unavailable` and `notification_repository_failed` without exposing raw SQL.
- [x] Implement recipient and actor checks, idempotent insert, conflict readback and actor-scoped list mapping to camelCase `InAppNotification`.
- [x] Wire `DATA_BACKEND=postgres` to `PostgresNotificationRepository`, retain `postgres_business_not_ready_for_production`, and default transitional behavior to Supabase.
- [x] Run all notification unit tests, lint and typecheck; expect PASS.
- [x] Commit `feat(notifications): add PostgreSQL repository`.

### Task 3: Runtime Cutover And Settings Cleanup

**Files:** Modify `app/(workspace)/workspace/notifications/page.tsx`, auth/settings source tests; delete `lib/domain/settings/queries.ts` and `tests/unit/settings/queries.test.ts`; create `tests/unit/notifications/postgres-entrypoints.test.ts`.

**Interfaces:** Consumes `listWorkspaceNotifications(actor.id)` and the existing domestic Request Actor; produces Supabase-free notification and settings runtime entrypoints.

- [x] Write RED source tests requiring the notification page to use `requireRequestActor` and `listWorkspaceNotifications`, while rejecting `createServiceClient`, Supabase imports, direct `.from("notifications")` and `auth.getUser`.
- [x] Require settings to retain domestic Actor, role guards and secure Cookie attributes; require obsolete settings query source removal.
- [x] Run `pnpm exec vitest run tests/unit/notifications/postgres-entrypoints.test.ts tests/unit/auth/domestic-order-read-entrypoints.test.ts tests/unit/workspace-settings-ui.test.ts`; expect direct Supabase failures.
- [x] Switch the page to `const notifications = await listWorkspaceNotifications(actor.id)` and remove the service-client import.
- [x] Delete the unused Supabase settings query module and adapter-specific tests; classify notification/settings pages as domestic paths in source-boundary tests.
- [x] Run targeted notification/auth/settings tests and `DATA_BACKEND=supabase pnpm typecheck`; expect PASS.
- [x] Commit `refactor(notifications): switch workspace runtime`.

### Task 4: PostgreSQL Rehearsal And Handoff

**Files:** Create `tests/integration/notifications/postgres-workflow.test.ts`, `scripts/run-domestic-notification-rehearsal.mjs`, runbook and handoff; modify `package.json` and this checklist.

**Interfaces:** Produces `pnpm run db:domestic:rehearse-notifications` using the disposable PostgreSQL 17 migration runner and application role.

- [x] Add an integration test accepting only loopback `DOMESTIC_NOTIFICATION_TEST_DATABASE_URL`, database `/mshcode_domestic_notification_test` and no URL query string.
- [x] Create two active identities and one suspended identity; verify stable ID and one row for a duplicate event, recipient isolation, null system actor and invalid/suspended recipient rejection.
- [x] Assert the workflow creates no payment, refund or profit-share rows.
- [x] Add `db:domestic:rehearse-notifications` with pinned PostgreSQL 17, migration/application roles, domestic migrations and automatic container cleanup.
- [x] Print `domestic_notification_rehearsal_passed` and `role=application recipient_isolation=verified event_deduplication=verified suspended_guard=verified best_effort_boundary=verified payment_routes=closed`.
- [x] Document local-only operation, privacy boundaries, best-effort behavior, settings cleanup, remaining admin/COS/SES work and production prohibition.
- [x] Run `DATA_BACKEND=supabase pnpm lint`, typecheck, full tests, build, notification rehearsal and `git diff --check`; record exact counts.
- [x] Mark every plan checkbox complete only after evidence exists.
- [x] Commit `test(notifications): rehearse PostgreSQL workflow`.

## Plan Self-Review

- Every active notification read and write has a backend-neutral path.
- Recipient isolation and idempotency are verified in unit and real PostgreSQL tests.
- Best-effort notification failure cannot reverse completed business work.
- Settings retain domestic Actor and Cookie behavior without unused Supabase query code.
- No new email, queue, payment or production behavior is introduced.
