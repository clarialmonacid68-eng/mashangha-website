# Domestic Demand and Quote Repositories Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move demand and quote runtime data access behind backend-neutral repositories with native PostgreSQL transactions.

**Architecture:** `DemandRepository` owns demand lifecycle and reads; `QuoteRepository` owns quote reads/writes and the complete quote-selection transaction. Supabase adapters preserve production behavior while PostgreSQL adapters use parameterized SQL, explicit Actor checks and row locks.

**Tech Stack:** TypeScript, Next.js 16, Supabase JS transition adapters, native `pg`, PostgreSQL 17, Vitest, Docker.

## Global Constraints

- No production connections, deployment, push or production backend switch.
- Production PostgreSQL business mode remains blocked.
- All write Actor IDs come from server session resolution.
- SQL is parameterized and logs contain no business payloads.
- Multi-table writes are atomic; public reads expose only published unsuspended demands.
- `PAYMENT_PROVIDER=mock` remains unchanged.

---

### Task 1: Demand Contract and Supabase Adapter

**Files:** Create `lib/domain/demands/repository.ts`, `lib/domain/demands/repositories/supabase.ts`; modify `lib/domain/demands/service.ts`, demand unit/integration tests.

- [ ] Write failing service tests using a fake `DemandRepository` for create, submit, public filters and owner reads.
- [ ] Define methods for create/update/submit/publish/match/close, customer context/list and public list/detail.
- [ ] Move existing Supabase queries/RPC into `SupabaseDemandRepository` without changing behavior.
- [ ] Make service signatures Actor/input first with optional injected Repository; update Supabase integration tests to inject the adapter.
- [ ] Run `corepack pnpm exec vitest run tests/unit/demands tests/integration/demands/lifecycle.test.ts` and commit `refactor(demands): extract repository contract`.

### Task 2: PostgreSQL Demand Repository

**Files:** Create `lib/domain/demands/repositories/postgres.ts`, `lib/domain/demands/errors.ts`, `tests/unit/demands/postgres-repository.test.ts`.

- [ ] Write RED tests for parameterized filters, escaped ILIKE, safe bigint conversion, Actor ownership and transaction rollback.
- [ ] Implement atomic draft plus attachments, owner-locked update/submit/close, admin publish/match and bounded public reads.
- [ ] Add fail-closed factory selection and stable errors: `demand_actor_unavailable`, `demand_not_editable`, `demand_not_found`, `demand_repository_failed`, `demand_database_unavailable`.
- [ ] Run targeted tests, lint/typecheck and commit `feat(demands): add PostgreSQL repository`.

### Task 3: Quote Contract and PostgreSQL Transaction

**Files:** Create `lib/domain/quotes/repository.ts`, `lib/domain/quotes/repositories/supabase.ts`, `lib/domain/quotes/repositories/postgres.ts`, `lib/domain/quotes/errors.ts`; modify quote service/form and tests.

- [ ] Write service RED tests for validated create/select and list delegation.
- [ ] Move Supabase RPC/query behavior into the transition adapter.
- [ ] Write PostgreSQL RED tests for approved developer gate, demand lock, self-quote rejection, parameterized insert and full selection transaction order/rollback.
- [ ] Implement quote create and select transaction, including rejected siblings, order insertion and demand matched update.
- [ ] Normalize joined demand title and safe integer fields at the repository boundary; add factory tests.
- [ ] Run targeted tests and commit `feat(quotes): add PostgreSQL repository`.

### Task 4: Switch Runtime Entrypoints

**Files:** Modify public demand pages, customer/developer demand and quote pages, three API routes; add `tests/unit/demands/postgres-entrypoints.test.ts` and update Auth source-boundary tests.

- [ ] Write RED source tests rejecting Supabase imports, factories and direct query chains in all nine entrypoints.
- [ ] Remove client construction and use default repository-backed services while preserving Actor/role checks, redirects and response shapes.
- [ ] Update quote form helper to call the repository-backed service without a client parameter.
- [ ] Run all demand/quote/page/API unit tests and typecheck; commit `refactor(marketplace): route demand quote entrypoints`.

### Task 5: Disposable PostgreSQL Workflow Rehearsal

**Files:** Create `tests/integration/marketplace/postgres-demand-quote.test.ts`, `scripts/run-domestic-marketplace-rehearsal.mjs`, deployment runbook and handoff; modify `package.json`.

- [ ] Create synthetic customer, two approved developers and forbidden actors with the application role.
- [ ] Test draft plus attachments, submit/publish, public filtering, valid quotes, self/unauthorized quote rejection and private quote lists.
- [ ] Race two quote selections and require exactly one success; verify order, selected/rejected quote states and matched demand.
- [ ] Add `db:domestic:rehearse-marketplace` using the pinned PostgreSQL 17 image, role bootstrap, migrations and automatic cleanup.
- [ ] Run rehearsal, lint, typecheck, full Vitest, build and `git diff --check`; document remaining Supabase domains and commit `test(marketplace): rehearse demand quote repositories`.

## Plan Self-Review

- Demand and quote remain separate boundaries; only selection owns cross-domain writes.
- Runtime and transition behavior, permissions, concurrency, rollback and public privacy all have tests.
- Storage objects, admin UI, later order workflow and production operations remain excluded.
