# Production PostgreSQL Release Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow domestic PostgreSQL repositories when production explicitly sets `DATA_BACKEND=postgres`.

**Architecture:** Keep repository selection environment-driven. Remove only the temporary `NODE_ENV=production` rejection; retain configuration validation, PostgreSQL TLS enforcement, payment mocking, and deployment controls.

**Tech Stack:** Next.js, TypeScript, Vitest, PostgreSQL (`pg`), pnpm.

## Global Constraints

- Do not access or modify Tencent Cloud, production configuration, database data, or running services.
- Keep `PAYMENT_PROVIDER=mock` and the existing PostgreSQL connection/TLS validation.
- Retain explicit rejection for missing or invalid `DATA_BACKEND` values.
- Use test-first red-green cycles before changing production source.
- Finish with `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, and `git diff --check`.

---

### Task 1: Require Production PostgreSQL Factory Selection

**Files:**
- Modify: `tests/unit/auth/domestic-repository-factory.test.ts:78-91`
- Modify: `tests/unit/developers/repository-factory.test.ts:39-53`
- Modify: `tests/unit/admin/repository-factory.test.ts:39-53`
- Modify: `tests/unit/notifications/repository-service.test.ts:38-49`
- Create: `tests/unit/domain/postgres-production-factories.test.ts`

**Interfaces:**
- Consumes: each `get*Repository()` function with `DATA_BACKEND=postgres`.
- Produces: regression coverage requiring native PostgreSQL selection in production mode.

- [ ] **Step 1: Replace each production-rejection assertion with a production-selection assertion**

```ts
vi.stubEnv("DATA_BACKEND", "postgres");
vi.stubEnv("NODE_ENV", "production");
vi.stubEnv("DATABASE_URL", "postgres://localhost/mshcode_test");
vi.stubEnv("DATABASE_SSL_MODE", "require");
expect((await loadRepository()).constructor.name).toBe("PostgresDeveloperRepository");
```

- [ ] **Step 2: Add a table-driven test for demand, quote, product, order, dispute, and finance factories**

```ts
const factories = [
  ["demand", "@/lib/domain/demands/repository", "getDemandRepository", "PostgresDemandRepository"],
  ["quote", "@/lib/domain/quotes/repository", "getQuoteRepository", "PostgresQuoteRepository"],
  ["product", "@/lib/domain/products/repository", "getProductRepository", "PostgresProductRepository"],
  ["order", "@/lib/domain/orders/repository", "getOrderRepository", "PostgresOrderRepository"],
  ["dispute", "@/lib/domain/disputes/repository", "getDisputeRepository", "PostgresDisputeRepository"],
  ["finance", "@/lib/domain/finance/repository", "getFinancialRepository", "PostgresFinancialRepository"],
] as const;
```

- [ ] **Step 3: Run focused tests and verify they fail because temporary gates throw**

Run: `pnpm test tests/unit/auth/domestic-repository-factory.test.ts tests/unit/developers/repository-factory.test.ts tests/unit/admin/repository-factory.test.ts tests/unit/notifications/repository-service.test.ts tests/unit/domain/postgres-production-factories.test.ts`

Expected: failures containing `postgres_auth_not_ready_for_production` or `postgres_business_not_ready_for_production`.

- [ ] **Step 4: Commit the red tests**

```bash
git add tests/unit/auth/domestic-repository-factory.test.ts tests/unit/developers/repository-factory.test.ts tests/unit/admin/repository-factory.test.ts tests/unit/notifications/repository-service.test.ts tests/unit/domain/postgres-production-factories.test.ts
git commit -m "test(postgres): require production repository selection"
```

### Task 2: Remove the Temporary Runtime Gates

**Files:**
- Modify: `lib/auth/repository.ts:89-96`
- Modify: `lib/notifications/repository.ts:28-41`
- Modify: `lib/domain/{admin,demands,developers,disputes,finance,orders,products,quotes}/repository.ts`

**Interfaces:**
- Consumes: red tests from Task 1.
- Produces: existing factory APIs with production-safe PostgreSQL selection.

- [ ] **Step 1: Remove only the `NODE_ENV` branch from every PostgreSQL case**

```ts
if (backend === "postgres") {
  repository = new PostgresOrderRepository();
  return repository;
}
```

The authentication factory uses `PostgresDomesticAuthRepository`. Do not change explicit `supabase`, missing, or invalid backend paths.

- [ ] **Step 2: Re-run the focused suites and verify all production-selection assertions pass**

Run: `pnpm test tests/unit/auth/domestic-repository-factory.test.ts tests/unit/developers/repository-factory.test.ts tests/unit/admin/repository-factory.test.ts tests/unit/notifications/repository-service.test.ts tests/unit/domain/postgres-production-factories.test.ts`

Expected: all tests pass without a database connection attempt.

- [ ] **Step 3: Commit the implementation**

```bash
git add lib/auth/repository.ts lib/notifications/repository.ts lib/domain/admin/repository.ts lib/domain/demands/repository.ts lib/domain/developers/repository.ts lib/domain/disputes/repository.ts lib/domain/finance/repository.ts lib/domain/orders/repository.ts lib/domain/products/repository.ts lib/domain/quotes/repository.ts
git commit -m "feat(postgres): allow approved production repositories"
```

### Task 3: Align Documentation and Formatting

**Files:**
- Modify: `README.md:137-145`
- Modify: `docs/deployment/generated/tencent-cloud-domestic-env.example:21-23`
- Modify: Markdown files reported by `git diff --check`

**Interfaces:**
- Consumes: production PostgreSQL factory support from Task 2.
- Produces: accurate cutover guidance and a whitespace-clean diff.

- [ ] **Step 1: State that PostgreSQL is permitted only after reviewed migration, shadow verification, and an approved maintenance window**

```md
- `DATA_BACKEND=postgres` is permitted only after the reviewed domestic migration, shadow verification, and approved maintenance-window cutover.
```

- [ ] **Step 2: Remove only trailing whitespace from files reported by `git diff --check`**

Run: `git diff --check origin/main...HEAD`

Expected: no output and exit status 0.

- [ ] **Step 3: Commit documentation and formatting**

```bash
git add README.md docs/deployment/generated/tencent-cloud-domestic-env.example docs/agent-handoffs docs/superpowers
git commit -m "docs(postgres): document production cutover readiness"
```

### Task 4: Verify the Branch

**Files:**
- Verify: source, tests, and documentation changed in Tasks 1-3.

**Interfaces:**
- Consumes: all prior commits.
- Produces: evidence suitable for draft PR review; no deployment action.

- [ ] **Step 1: Run complete verification**

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm build
git diff --check origin/main...HEAD
git merge-tree "$(git merge-base origin/main HEAD)" origin/main HEAD
```

Expected: all commands exit 0; `git diff --check` is silent; merge output has no conflict markers.

- [ ] **Step 2: Inspect final scope**

```bash
git status --short
git log --oneline origin/main..HEAD
git diff --stat origin/main...HEAD
```

Expected: no uncommitted changes and a reviewable diff.

- [ ] **Step 3: Do not push, deploy, merge, or alter cloud resources without a separate explicit confirmation**
