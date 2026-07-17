# Domestic Product Repository Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move active product marketplace reads, submission, moderation and offline purchase intents behind a backend-neutral repository.

**Architecture:** Domain services normalize inputs and log completed actions. Supabase preserves transition behavior; PostgreSQL uses actor-scoped queries and atomic submission/moderation transactions while never reading secrets from public paths or confirming purchases.

**Tech Stack:** TypeScript, Next.js, native `pg`, Supabase transition adapter, PostgreSQL 17, Vitest, Docker.

## Global Constraints

- Never expose `product_secrets` through public/admin reads.
- Never call `confirmProductPurchase` or populate a new `delivered_payload`.
- Purchase records are offline intent only; do not create payment records.
- Verify developer, buyer and administrator actors in SQL.
- No production, deployment, backend switch or remote push.

---

### Task 1: Contract, Services And Supabase Adapter

**Files:** Create `lib/domain/products/repository.ts`, `lib/domain/products/repositories/supabase.ts`; refactor `lib/domain/products/service.ts`; add `tests/unit/products/repository-service.test.ts`.

- [x] Write RED tests with a fake `ProductRepository` covering public filters, parsed submission, purchase intent, buyer/seller/admin lists, review and suspension validation.
- [x] Run `pnpm exec vitest run tests/unit/products/repository-service.test.ts`; expect missing contract/signatures.
- [x] Define methods `listPublished`, `getPublished`, `listSeller`, `createForReview`, `createPurchaseIntent`, `listBuyerPurchases`, `listAdmin`, `review`, `setSuspended` and the `DATA_BACKEND` factory.
- [x] Move existing Supabase queries/RPCs and product moderation writes into `SupabaseProductRepository`; preserve public selected columns and buyer-owned historical `delivered_payload`.
- [x] Refactor services to parse `ProductInput`, sanitize keyword filters, validate moderation notes/decisions, delegate, and log only after success.
- [x] Run `pnpm exec vitest run tests/unit/products`; expect PASS.
- [x] Commit `refactor(products): extract repository contract`.

### Task 2: PostgreSQL Reads And Transactions

**Files:** Create `lib/domain/products/errors.ts`, `lib/domain/products/repositories/postgres.ts`; add `tests/unit/products/postgres-repository.test.ts`.

- [x] Write RED SQL tests proving public queries select explicit safe columns, require published/unsuspended state, parameterize category/keyword, and never mention `product_secrets`.
- [x] Write RED transaction tests for approved-developer submission (product + secret + pending review), purchase intent guards, admin review/audit and suspension/audit.
- [x] Run `pnpm exec vitest run tests/unit/products/postgres-repository.test.ts`; expect missing implementation.
- [x] Implement stable `product_*` error mapping and database-unavailable mapping.
- [x] Implement seller/buyer/admin actor-scoped reads with safe bigint normalization where provider/UI requires numbers.
- [x] Implement submission transaction with active approved-developer verification and rollback-safe secret write.
- [x] Implement purchase transaction with actor verification, product lock, published/unsuspended/self-purchase guards and `intent-<uuid>` record only.
- [x] Implement admin verification, pending-review decision mapping, suspension and atomic audit rows.
- [x] Run `pnpm exec vitest run tests/unit/products`; expect PASS.
- [x] Commit `feat(products): add PostgreSQL repository`.

### Task 3: Runtime Cutover And Secret Boundaries

**Files:** Modify public product list/detail, developer product page, purchases page and admin products page; add `tests/unit/products/postgres-entrypoints.test.ts`; update affected auth/source tests and explicit Supabase integration callers.

- [x] Write RED source tests requiring product services without `createServiceClient` in all five entrypoints and rejecting `product_secrets`/`confirmProductPurchase`; public/admin paths also reject `delivered_payload`.
- [x] Run source tests; expect direct Supabase failures.
- [x] Switch public list/detail, developer list/submission, purchase intent/buyer list and admin list/review/suspension to backend-neutral services.
- [x] Keep buyer display of actor-scoped historical `delivered_payload`; do not add confirmation actions.
- [x] Update Supabase-specific tests to inject `SupabaseProductRepository` explicitly.
- [x] Run targeted product/auth tests plus `DATA_BACKEND=supabase pnpm typecheck`; expect PASS.
- [x] Commit `refactor(products): switch runtime entrypoints`.

### Task 4: PostgreSQL Rehearsal And Handoff

**Files:** Add `tests/integration/products/postgres-workflow.test.ts`, `scripts/run-domestic-product-rehearsal.mjs`, package command, runbook and handoff; update this checklist.

- [x] Add a local-URL-guarded integration test using database `mshcode_domestic_product_test` and application role.
- [x] Prove unapproved submission rejection, approved submission, secret isolation, admin approve/reject/audit, public visibility, purchase intent, self-purchase rejection, buyer ownership, suspend/hide/block and resume.
- [x] Assert the new intent has null `delivered_payload` and no payment rows are created.
- [x] Add `db:domestic:rehearse-products` using pinned PostgreSQL 17 disposable-container safety and print `domestic_product_rehearsal_passed` plus verified boundary labels.
- [x] Document local execution, expected output, secret/payment exclusions and remaining migration work.
- [x] Run lint, typecheck, full tests, build, rehearsal and `git diff --check`; record exact counts.
- [x] Commit `test(products): rehearse PostgreSQL workflow`.

## Plan Self-Review

- Active product workflows are covered end to end.
- Public/admin reads exclude secrets and delivered payloads.
- Buyer history can read only its own historical delivered snapshot.
- Purchase confirmation and platform payment remain absent.
- Moderation and audits are atomic.
