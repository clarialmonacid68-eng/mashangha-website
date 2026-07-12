# Domestic Developer Repository Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Route developer profile reads and developer application writes through a backend-neutral repository with Supabase and native PostgreSQL implementations.

**Architecture:** The developer service owns input parsing and delegates persistence to a `DeveloperRepository`. A Supabase adapter preserves current production behavior, while a PostgreSQL adapter implements the same rules with parameterized SQL and explicit transactions; server entrypoints resolve the adapter from `DATA_BACKEND` instead of constructing Supabase clients.

**Tech Stack:** TypeScript, Next.js 16 server components/routes/actions, Supabase JS transition adapter, native `pg`, PostgreSQL 17, Vitest, Docker.

## Global Constraints

- Do not connect to production, deploy, push, or change the production backend.
- Production remains `DATA_BACKEND=supabase`; production PostgreSQL selection must fail closed.
- Repository writes use only the actor ID resolved by `requireRequestActor()`.
- PostgreSQL statements must be parameterized; developer application fields must never appear in logs.
- Developer role/profile writes must be atomic and must reject missing or suspended profiles.
- Public reads return only approved profiles and never private contact, payout, rejection, or review fields.
- Preserve current Supabase behavior while that backend remains active.

---

### Task 1: Extract the Developer Repository Contract and Supabase Adapter

**Files:**
- Create: `lib/domain/developers/repository.ts`
- Create: `lib/domain/developers/repositories/supabase.ts`
- Modify: `lib/domain/developers/service.ts`
- Modify: `tests/unit/developers/service.test.ts`
- Modify: `tests/unit/auth/domestic-marketplace-services.test.ts`
- Modify: `tests/integration/developers/apply.test.ts`

**Interfaces:**
- Produces: `DeveloperRepository`, `DeveloperApplication`, `getDeveloperRepository()`, `SupabaseDeveloperRepository`.
- Service signatures become `getDeveloperOwnProfile(userId, repository?)`, `listPublicDevelopers(repository?)`, `getPublicDeveloperDetail(userId, repository?)`, `applyForDeveloperRole(actorId, repository?)`, and `submitDeveloperApplication(actorId, input, repository?)`.

- [ ] Write failing service tests with a fake `DeveloperRepository`; require parsed application fields and the server actor ID to be passed to the repository, and require reads to return repository values without Supabase query-chain calls.

- [ ] Run:

```bash
corepack pnpm exec vitest run tests/unit/developers/service.test.ts tests/unit/auth/domestic-marketplace-services.test.ts
```

Expected: fail because `DeveloperRepository` and the new service signatures do not exist.

- [ ] Define exact repository methods:

```ts
export type DeveloperRepository = {
  applyForRole(actorId: string): Promise<void>;
  getOwnProfile(userId: string): Promise<DeveloperOwnProfile | null>;
  getPublicDetail(userId: string): Promise<PublicDeveloperDetail | null>;
  listPublic(): Promise<PublicDeveloperListItem[]>;
  submitApplication(
    actorId: string,
    application: DeveloperApplication,
  ): Promise<DeveloperProfileRow>;
};
```

- [ ] Move existing table/RPC operations unchanged into `SupabaseDeveloperRepository`, accepting a `SupabaseClient<Database>` constructor argument defaulting to `createServiceClient()`.

- [ ] Refactor the service to parse input once and call the repository. Keep public result types exported from the service/repository boundary so pages do not depend on Supabase types.

- [ ] Update the existing Supabase integration test to inject `new SupabaseDeveloperRepository(admin)`; preserve all existing application behavior assertions.

- [ ] Run the targeted tests and commit:

```bash
corepack pnpm exec vitest run tests/unit/developers/service.test.ts tests/unit/auth/domestic-marketplace-services.test.ts tests/integration/developers/apply.test.ts
git add lib/domain/developers tests/unit/developers/service.test.ts tests/unit/auth/domestic-marketplace-services.test.ts tests/integration/developers/apply.test.ts
git commit -m "refactor(developers): extract repository contract"
```

### Task 2: Implement the Native PostgreSQL Developer Repository

**Files:**
- Create: `lib/domain/developers/repositories/postgres.ts`
- Create: `lib/domain/developers/errors.ts`
- Create: `tests/unit/developers/postgres-repository.test.ts`
- Modify: `lib/domain/developers/repository.ts`

**Interfaces:**
- Consumes: `DeveloperRepository`, `PostgresQueryExecutor`, `getPostgresPool()`, `withTransaction()`.
- Produces: `PostgresDeveloperRepository` and safe developer-domain error mapping.

- [ ] Write failing unit tests using a query/connect fake. Assert public list/detail SQL contains `review_status = 'approved'`, all actor/application values are in the parameter array, and no value is interpolated into SQL.

- [ ] Add transaction tests requiring this order for `applyForRole`: `BEGIN`, actor `FOR UPDATE`, developer profile insert, role insert, `COMMIT`; a missing actor throws `developer_actor_unavailable`; any query failure executes `ROLLBACK`.

- [ ] Add transaction tests requiring submission to insert the developer role and upsert every parsed profile field, set `review_status='pending'`, clear `rejection_reason`, `starting_price_cents`, and `hourly_rate_cents`, then return the row.

- [ ] Implement `PostgresDeveloperRepository` with read methods on the pool and write methods inside `withTransaction()`. Use explicit column lists and convert unknown database values only at the repository boundary.

- [ ] Implement `runDeveloperPostgresOperation(operation, callback)` so expected `developer_actor_unavailable` survives unchanged, unavailable SQL/network failures become `developer_database_unavailable`, and all other failures become `developer_repository_failed`. Logs contain operation, duration, SQL code and constraint only.

- [ ] Add the factory branch:

```ts
if (backend === "postgres") {
  if (process.env.NODE_ENV === "production") {
    throw new Error("postgres_business_not_ready_for_production");
  }
  return new PostgresDeveloperRepository();
}
```

- [ ] Run and commit:

```bash
corepack pnpm exec vitest run tests/unit/developers/postgres-repository.test.ts tests/unit/developers/service.test.ts
git add lib/domain/developers tests/unit/developers/postgres-repository.test.ts
git commit -m "feat(developers): add PostgreSQL repository"
```

### Task 3: Switch Developer Server Entrypoints to the Repository Factory

**Files:**
- Modify: `app/(marketing)/developers/page.tsx`
- Modify: `app/(marketing)/developers/[id]/page.tsx`
- Modify: `app/(workspace)/workspace/developer/apply/page.tsx`
- Modify: `app/(workspace)/workspace/developer/profile/page.tsx`
- Modify: `app/api/developers/apply/route.ts`
- Create: `tests/unit/developers/repository-factory.test.ts`
- Create: `tests/unit/developers/postgres-entrypoints.test.ts`

**Interfaces:**
- Consumes: default service repository resolution from Tasks 1 and 2.
- Produces: five developer entrypoints with no runtime Supabase client construction.

- [ ] Write failing factory tests for `supabase`, `postgres`, missing/invalid backend, singleton reuse, missing PostgreSQL database configuration, and production PostgreSQL rejection.

- [ ] Write a source-boundary test that reads the five entrypoint files and rejects imports/calls containing `createClient`, `createServiceClient`, `@supabase/supabase-js`, or direct `.from(`/`.rpc(` access.

- [ ] Remove Supabase client creation from all five entrypoints and call the new service signatures. Keep existing Actor/role checks, response shapes, redirects, not-found behavior and user-facing errors unchanged.

- [ ] Run UI/API and factory tests:

```bash
corepack pnpm exec vitest run tests/unit/developers tests/unit/auth/domestic-marketplace-services.test.ts
```

- [ ] Commit:

```bash
git add app/'(marketing)'/developers app/'(workspace)'/workspace/developer app/api/developers lib/domain/developers tests/unit/developers
git commit -m "refactor(developers): route entrypoints through repository"
```

### Task 4: Prove the PostgreSQL Developer Flow in a Disposable Database

**Files:**
- Create: `tests/integration/developers/postgres-repository.test.ts`
- Create: `scripts/run-domestic-developer-rehearsal.mjs`
- Create: `docs/deployment/domestic-developer-repository-runbook.md`
- Create: `docs/agent-handoffs/2026-07-12-codex-domestic-developer-repository.md`
- Modify: `package.json`

**Interfaces:**
- Integration test consumes `DOMESTIC_DEVELOPER_TEST_DATABASE_URL`, which must point to loopback database `mshcode_domestic_developer_test`.
- Package command produces `domestic_developer_rehearsal_passed` from a pinned PostgreSQL 17 container.

- [ ] Add an integration test that creates synthetic domestic identities/profiles, applies twice, submits an application, verifies role uniqueness and `pending`, simulates rejection then resubmits and verifies rejection/price clearing, approves one profile, and proves public/private field boundaries plus suspended-actor rejection.

- [ ] Implement the rehearsal script using the existing pinned PostgreSQL image digest, role bootstrap, `0001`/`0002` migrations, the application login, and automatic cleanup in `finally`.

- [ ] Add:

```json
"db:domestic:rehearse-developers": "node scripts/run-domestic-developer-rehearsal.mjs"
```

- [ ] Document environment variables, local-only safety checks, production prohibition, error codes, and the remaining domains that still use Supabase.

- [ ] Run final verification:

```bash
corepack pnpm run db:domestic:rehearse-developers
DATA_BACKEND=supabase corepack pnpm lint
DATA_BACKEND=supabase corepack pnpm typecheck
DATA_BACKEND=supabase corepack pnpm test
DATA_BACKEND=supabase corepack pnpm build
git diff --check
```

- [ ] Commit:

```bash
git add package.json scripts/run-domestic-developer-rehearsal.mjs tests/integration/developers/postgres-repository.test.ts docs/deployment/domestic-developer-repository-runbook.md docs/agent-handoffs/2026-07-12-codex-domestic-developer-repository.md
git commit -m "test(developers): rehearse PostgreSQL repository"
```

## Plan Self-Review

- Scope is limited to developer profile and application behavior; admin moderation, settings and later marketplace domains remain separate.
- Every write path preserves explicit Actor checks and atomic role/profile changes.
- Supabase behavior remains covered while PostgreSQL gains unit and real-database evidence.
- No production connection, deployment, backend switch, storage migration, email activation or payment activation is included.
