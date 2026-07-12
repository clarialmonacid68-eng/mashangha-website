# Domestic Order Collaboration Repository Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move participant order reads, messaging, delivery, acceptance/rejection and reviews behind a backend-neutral OrderRepository.

**Architecture:** A Supabase adapter preserves current RPC/query behavior; a native PostgreSQL adapter uses participant-scoped reads and row-locked transactions. Domain services validate input and emit notifications only after repository success.

**Tech Stack:** TypeScript, Next.js, Supabase transition adapter, native `pg`, PostgreSQL 17, Vitest, Docker.

## Global Constraints

- No production connection, deployment, push or backend switch.
- Exclude Storage signing, disputes, settlement and admin governance.
- Actor IDs come only from server session resolution.
- Participant authorization must be enforced inside every repository query.
- Multi-table commands are atomic and SQL is parameterized.

---

### Task 1: Contract and Supabase Adapter
- [ ] Write service RED tests using a fake OrderRepository.
- [ ] Define read/write result types and repository factory.
- [ ] Move database queries and collaboration RPCs into `SupabaseOrderRepository`.
- [ ] Keep Storage signing and settlement functions outside the new contract.
- [ ] Update Supabase integration tests and commit `refactor(orders): extract collaboration repository`.

### Task 2: PostgreSQL Reads and Messaging
- [ ] Write RED tests for participant-scoped list/detail and child-table joins.
- [ ] Implement safe bigint normalization and explicit selected columns.
- [ ] Write RED transaction tests for message plus attachments, frozen and outsider rejection.
- [ ] Implement and commit `feat(orders): add PostgreSQL collaboration reads`.

### Task 3: Delivery, Acceptance, Rejection and Reviews
- [ ] Write RED tests matching the existing RPC state rules and lock order.
- [ ] Implement delivery version transaction and attachment metadata batch.
- [ ] Implement accept/reject status history transactions and review uniqueness.
- [ ] Add stable error mapping and commit `feat(orders): add PostgreSQL delivery workflow`.

### Task 4: Runtime Entrypoints and Rehearsal
- [ ] Add source tests rejecting Supabase access in order list/detail and collaboration APIs.
- [ ] Switch entrypoints while leaving file signing APIs on the Storage boundary.
- [ ] Add pinned PostgreSQL 17 application-role workflow rehearsal.
- [ ] Run lint, typecheck, full tests, build and `git diff --check`.
- [ ] Document remaining boundaries and commit `test(orders): rehearse PostgreSQL collaboration`.

## Plan Self-Review

- Database collaboration is complete without pretending COS is ready.
- Every child read proves order participation in SQL.
- Notifications remain post-commit side effects consistent with current behavior.
