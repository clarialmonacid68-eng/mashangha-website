# Domestic Schema Migration Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce a complete, versioned, Supabase-independent PostgreSQL schema for TencentDB, a checksum-verified migration runner, and least-privilege database role bootstrap controls.

**Architecture:** Rebuild the known production schema in a disposable PostgreSQL 17 container from the ordered historical migrations, remove Supabase-only schemas, RLS policies, roles, and browser RPCs, then dump a deterministic `public` schema as migration `0001`. Apply versioned migrations through native `pg` under a dedicated `mshcode_migrator` role; migration checksums are immutable and the application receives only DML plus the six Auth RPC grants it currently needs.

**Tech Stack:** Node.js ESM, PostgreSQL 17, Docker, `pg`, Vitest, versioned SQL.

## Global Constraints

- Do not connect to or modify production during implementation or verification.
- Preserve `auth_identities.id = profiles.id = old auth.users.id`.
- Do not copy Supabase password hashes, JWT sessions, RLS policies, Storage metadata, or Supabase roles.
- Do not create a PostgREST compatibility layer or a long-term dual-write path.
- Keep `PAYMENT_PROVIDER=mock`; do not add payment, refund, settlement, or reconciliation capability.
- The generated target schema must contain no `auth.uid()`, `auth.users`, `storage.*`, `anon`, `authenticated`, or `service_role` dependency.
- Production remains `DATA_BACKEND=supabase` until all business repositories, COS, SES, rehearsals, and final cutover gates are complete.

---

### Task 1: Lock the Domestic Schema Contract

**Files:**
- Create: `tests/unit/database/domestic-schema.test.ts`
- Create: `scripts/domestic-db/source-compatibility.sql`
- Create: `scripts/domestic-db/cleanup-domestic-schema.sql`
- Create: `scripts/domestic-db/generate-schema.mjs`
- Create: `database/domestic/migrations/0001_domestic_schema.sql`
- Modify: `.gitignore`
- Modify: `package.json`

**Interfaces:**
- Consumes: ordered `supabase/migrations/*.sql`, Docker, and image `postgres:17-alpine`.
- Produces: deterministic `database/domestic/migrations/0001_domestic_schema.sql` with 26 target tables, 8 allowed project functions, no RLS policies, and the `profiles_id_fkey` target `public.auth_identities(id)`.

- [ ] **Step 1: Write the failing schema contract test**

Create a Vitest test that reads `0001_domestic_schema.sql`, normalizes comments and whitespace, and asserts:

```ts
const expectedTables = [
  "audit_logs", "auth_email_tokens", "auth_identities", "auth_sessions",
  "deliveries", "demand_attachments", "demands", "developer_profiles",
  "dispute_evidence", "disputes", "notifications", "order_attachments",
  "order_messages", "order_status_history", "orders", "payments",
  "product_purchases", "product_secrets", "products", "profiles",
  "profit_shares", "quotes", "refunds", "reviews", "supplement_orders",
  "user_roles",
];

for (const table of expectedTables) {
  expect(sql).toContain(`create table public.${table}`);
}
expect(sql).toContain(
  "foreign key (id) references public.auth_identities(id) on delete cascade",
);
expect(sql).not.toMatch(/auth\.uid|auth\.users|storage\.|\b(?:anon|authenticated|service_role)\b/);
expect(sql).not.toMatch(/create policy|enable row level security/);
```

- [ ] **Step 2: Run the test and verify RED**

Run:

```bash
DATA_BACKEND=supabase corepack pnpm exec vitest run tests/unit/database/domestic-schema.test.ts
```

Expected: FAIL because `database/domestic/migrations/0001_domestic_schema.sql` does not exist.

- [ ] **Step 3: Add the disposable source compatibility fixture**

`source-compatibility.sql` must create only the objects needed to replay historical Supabase migrations in an isolated generator database:

```sql
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create table auth.users (
  id uuid primary key,
  email text,
  phone text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  email_confirmed_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create function auth.uid()
returns uuid language sql stable as 'select null::uuid';
create schema storage;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false
);
```

- [ ] **Step 4: Add the cleanup SQL**

The cleanup script must drop every `public` policy, disable RLS on every `public` table, remove all non-extension functions except this exact allowlist, and finally drop the temporary `auth` and `storage` schemas:

```text
set_updated_at
auth_set_updated_at
create_domestic_identity_with_customer_role
create_domestic_session
replace_auth_email_token
reset_domestic_password
revoke_auth_session
verify_domestic_email_token
```

The function-drop query must exclude extension-owned functions by checking `pg_depend.deptype = 'e'`.

- [ ] **Step 5: Implement the deterministic generator**

`generate-schema.mjs` must:

```js
const image = "postgres:17-alpine";
const database = "mshcode_domestic_schema_generator";
const migrationOutput = "database/domestic/migrations/0001_domestic_schema.sql";
```

It starts a unique `--rm` container, waits for `pg_isready`, applies the compatibility fixture, applies every `supabase/migrations/*.sql` in lexical order with `ON_ERROR_STOP=1`, applies cleanup SQL, and runs:

```bash
pg_dump --schema-only --schema=public --no-owner --no-privileges
```

Sanitize the dump by removing `psql` backslash commands, version-specific `SET`/`set_config` prologue lines, and replacing `CREATE SCHEMA public;` with `CREATE SCHEMA IF NOT EXISTS public;`. Prefix the generated file with a warning that it is generated from ordered migrations and must not be edited manually. Always stop the container in `finally`.

- [ ] **Step 6: Generate the baseline and verify GREEN**

Run:

```bash
corepack pnpm run db:domestic:generate-schema
DATA_BACKEND=supabase corepack pnpm exec vitest run tests/unit/database/domestic-schema.test.ts
```

Expected: generator exits 0; the schema contract test passes.

- [ ] **Step 7: Commit the schema contract**

```bash
git add .gitignore package.json tests/unit/database/domestic-schema.test.ts scripts/domestic-db database/domestic/migrations/0001_domestic_schema.sql
git commit -m "feat(db): generate domestic PostgreSQL schema"
```

### Task 2: Add Checksum-Verified Migration Execution

**Files:**
- Create: `tests/unit/database/domestic-migration-runner.test.ts`
- Create: `scripts/domestic-db/lib/migrations.mjs`
- Create: `scripts/domestic-db/migrate.mjs`
- Modify: `package.json`

**Interfaces:**
- Consumes: `DOMESTIC_DATABASE_URL`, `DOMESTIC_EXPECTED_DATABASE`, `--confirm-domestic-target`, and sorted SQL files under `database/domestic/migrations`.
- Produces: `discoverMigrations(directory)`, `assertDomesticTarget(config, actual)`, `applyMigrations(pool, migrations)`, and CLI commands `status` / `up`.

- [ ] **Step 1: Write failing unit tests for safety and checksums**

Cover these exact cases:

```ts
expect(() => assertDomesticTarget({ confirmed: false }, actual)).toThrow(
  "domestic_target_confirmation_required",
);
expect(() => assertDomesticTarget({ expectedDatabase: "wrong" }, actual)).toThrow(
  "domestic_target_database_mismatch",
);
expect(discoverMigrations(tempDir).map((item) => item.version)).toEqual([
  "0001", "0002",
]);
expect(() => validateAppliedChecksum(applied, changed)).toThrow(
  "domestic_migration_checksum_mismatch:0001",
);
```

- [ ] **Step 2: Run the test and verify RED**

Run:

```bash
corepack pnpm exec vitest run tests/unit/database/domestic-migration-runner.test.ts
```

Expected: FAIL because `scripts/domestic-db/lib/migrations.mjs` does not exist.

- [ ] **Step 3: Implement migration discovery and validation**

`discoverMigrations()` accepts only filenames matching `^(\d{4})_[a-z0-9_]+\.sql$`, sorts by version, rejects duplicate versions, reads UTF-8 SQL, and calculates SHA-256. `assertDomesticTarget()` requires explicit confirmation, requires the expected database name, compares it with `select current_database()`, and rejects a URL whose database differs from the expected name.

- [ ] **Step 4: Implement transactional migration application**

`applyMigrations()` must:

```sql
set role mshcode_migrator;
select pg_advisory_lock(hashtextextended('mshcode_domestic_migrations', 0));
create table if not exists public.domestic_schema_migrations (
  version text primary key,
  filename text not null unique,
  checksum_sha256 text not null,
  applied_at timestamptz not null default clock_timestamp()
);
```

Before the first migration, fail when `public` contains application tables other than `domestic_schema_migrations`. For each pending file, run `BEGIN`, execute the SQL, insert its immutable version/filename/checksum, and `COMMIT`; on failure run `ROLLBACK`. Always release the advisory lock and pool.

- [ ] **Step 5: Add the CLI and verify GREEN**

Commands:

```bash
DOMESTIC_DATABASE_URL=postgres://mshcode_migrator:local_only@127.0.0.1:55432/mshcode_domestic_test \
DOMESTIC_EXPECTED_DATABASE=mshcode_domestic_test \
corepack pnpm run db:domestic:migrate -- status --confirm-domestic-target

DOMESTIC_DATABASE_URL=postgres://mshcode_migrator:local_only@127.0.0.1:55432/mshcode_domestic_test \
DOMESTIC_EXPECTED_DATABASE=mshcode_domestic_test \
corepack pnpm run db:domestic:migrate -- up --confirm-domestic-target
```

Expected: unit tests pass; missing flags or a database-name mismatch fail before DDL.

- [ ] **Step 6: Commit the migration runner**

```bash
git add package.json scripts/domestic-db/migrate.mjs scripts/domestic-db/lib/migrations.mjs tests/unit/database/domestic-migration-runner.test.ts
git commit -m "feat(db): add domestic migration runner"
```

### Task 3: Enforce Least-Privilege Database Roles

**Files:**
- Create: `database/domestic/bootstrap-roles.sql`
- Create: `database/domestic/migrations/0002_application_permissions.sql`
- Modify: `tests/unit/database/domestic-schema.test.ts`

**Interfaces:**
- Consumes: psql variables `migrator_login`, `migrator_password`, `app_login`, and `app_password` supplied at execution time; no secret values are stored in Git.
- Produces: NOLOGIN group roles `mshcode_migrator` and `mshcode_app`, two operator-named LOGIN roles, and an app role with no schema-create or DDL privilege.

- [ ] **Step 1: Extend the contract test and verify RED**

Assert the bootstrap script contains `\set ON_ERROR_STOP on`, creates the two group roles as `nologin`, consumes all four required psql variables, and never contains a literal password. Assert `0002_application_permissions.sql` revokes `CREATE` from `PUBLIC`, grants table DML and sequence usage to `mshcode_app`, revokes function execution from `PUBLIC`, and grants only the six Auth RPC signatures used by `PostgresDomesticAuthRepository`.

- [ ] **Step 2: Add the role bootstrap script**

Use `SELECT format('create role %I login password %L', :'role_name', :'role_password') \gexec` so role identifiers and password literals are quoted by PostgreSQL. Existing LOGIN roles are not silently repurposed: if an existing login is not already a member of the expected group role, abort. Grant the migrator login membership in `mshcode_migrator`, the app login membership in `mshcode_app`, and `CONNECT` on `current_database()` only.

- [ ] **Step 3: Add application permissions migration**

Apply this boundary:

```sql
revoke create on schema public from public;
revoke all on all tables in schema public from public;
revoke all on all sequences in schema public from public;
revoke execute on all functions in schema public from public;
grant usage on schema public to mshcode_app;
grant select, insert, update, delete on all tables in schema public to mshcode_app;
grant usage, select on all sequences in schema public to mshcode_app;
```

Then grant `EXECUTE` only on:

```text
create_domestic_identity_with_customer_role(uuid,text,text,text,text,timestamptz)
create_domestic_session(uuid,text,timestamptz,text)
replace_auth_email_token(uuid,text,text,timestamptz)
reset_domestic_password(text,text)
revoke_auth_session(text)
verify_domestic_email_token(text)
```

Add equivalent `ALTER DEFAULT PRIVILEGES FOR ROLE mshcode_migrator` statements for future tables/sequences, while leaving future functions non-executable until explicitly reviewed.

- [ ] **Step 4: Run tests and verify GREEN**

Run:

```bash
DATA_BACKEND=supabase corepack pnpm exec vitest run \
  tests/unit/database/domestic-schema.test.ts \
  tests/unit/database/domestic-migration-runner.test.ts
```

Expected: both files pass.

- [ ] **Step 5: Commit the permission boundary**

```bash
git add database/domestic tests/unit/database/domestic-schema.test.ts
git commit -m "feat(db): enforce domestic database roles"
```

### Task 4: Rehearse on Disposable PostgreSQL

**Files:**
- Create: `tests/integration/database/domestic-schema.test.ts`
- Create: `scripts/run-domestic-schema-rehearsal.mjs`
- Create: `docs/deployment/domestic-schema-migration-runbook.md`
- Create: `docs/agent-handoffs/2026-07-12-codex-domestic-schema-migration-foundation.md`
- Modify: `package.json`

**Interfaces:**
- Consumes: Docker `postgres:17-alpine`; no external database URL or production credential.
- Produces: one-command disposable rehearsal proving first-run migration, second-run no-op, checksum rejection, role permissions, schema shape, FK target, and absence of Supabase objects.

- [ ] **Step 1: Write the skipped-by-default PostgreSQL integration test**

Use `DOMESTIC_SCHEMA_TEST_DATABASE_URL`; reject anything except loopback host, no query string, and exact database `/mshcode_domestic_schema_test`. Assert:

```text
26 target data tables exist
profiles_id_fkey -> public.auth_identities(id), ON DELETE CASCADE
0 public RLS policies
0 public tables with relrowsecurity=true
0 function definitions containing auth.uid or auth.users
mshcode_app has SELECT/INSERT/UPDATE/DELETE but not CREATE on schema public
mshcode_app can execute the six Auth RPCs and cannot execute set_updated_at()
```

- [ ] **Step 2: Implement the rehearsal orchestrator**

The script starts a unique `--rm` PostgreSQL 17 container, creates database `mshcode_domestic_schema_test`, runs `bootstrap-roles.sql` with synthetic test-only passwords, runs migration `up` twice, runs the integration test, copies `0001` to a temporary migration directory and changes one byte to prove checksum mismatch rejection, then stops the container in `finally`.

- [ ] **Step 3: Run the full rehearsal**

Run:

```bash
corepack pnpm run db:domestic:rehearse-schema
```

Expected: first migration run applies `0001` and `0002`; second run reports zero pending; integration tests pass; the deliberate checksum mutation is rejected with `domestic_migration_checksum_mismatch:0001`.

- [ ] **Step 4: Document operation and limits**

The runbook must state that this batch does not export/import production data, migrate COS objects, configure SES, change production `DATA_BACKEND`, deploy, or connect to TencentDB. It must show role bootstrap, migration status/up commands, rollback boundary (restore an empty database from backup, not reverse DDL), and list the next batch: read-only archive export, empty-target import, count/key/digest/orphan verification.

- [ ] **Step 5: Run final verification**

Run:

```bash
DATA_BACKEND=supabase corepack pnpm lint
DATA_BACKEND=supabase corepack pnpm typecheck
DATA_BACKEND=supabase corepack pnpm test
DATA_BACKEND=supabase corepack pnpm build
corepack pnpm run db:domestic:rehearse-schema
git diff --check
```

Expected: every command exits 0; no production connection or deployment occurs.

- [ ] **Step 6: Commit the verified foundation**

```bash
git add package.json scripts/run-domestic-schema-rehearsal.mjs tests/integration/database/domestic-schema.test.ts docs/deployment/domestic-schema-migration-runbook.md docs/agent-handoffs/2026-07-12-codex-domestic-schema-migration-foundation.md
git commit -m "test(db): rehearse domestic schema migration"
```

## Plan Self-Review

- Spec coverage: this plan covers the complete domestic schema, version tracking, migration/app role separation, and a fresh-database rehearsal. Data archive export/import and cross-database validation are explicitly the next independently testable batch.
- Placeholder scan: no deferred implementation markers are present; all required commands, files, function allowlists, safety gates, and expected outcomes are explicit.
- Type/interface consistency: migration versions are four digits; all commands use `DOMESTIC_DATABASE_URL` plus `DOMESTIC_EXPECTED_DATABASE`; the Auth RPC signatures match `lib/auth/repositories/postgres.ts`.
