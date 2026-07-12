# Domestic Data Transfer and Validation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Export all durable Supabase business/Auth data through a read-only snapshot, atomically import it into an empty domestic PostgreSQL database, and prove counts, primary-key sets, stable row values, and foreign keys match.

**Architecture:** Maintain an explicit 24-table transfer catalog in foreign-key order, excluding only ephemeral `auth_email_tokens` and `auth_sessions`. Export each table as paginated canonical JSONL arrays whose values are PostgreSQL text representations, with SHA-256 metadata; import verified archives in one target transaction using parameterized batches; verify the target against archive counts/digests and dynamically inspect every PostgreSQL foreign key for orphans.

**Tech Stack:** Node.js ESM, native `pg`, PostgreSQL 17, JSONL, SHA-256, Docker, Vitest.

## Global Constraints

- Do not connect to or modify production during implementation or local verification.
- Export connections must use `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`.
- Preserve every UUID and stable column value; do not coerce PostgreSQL `bigint`, numeric, timestamp, array, enum, JSONB, or bytea values through JavaScript numbers.
- Transfer `public.auth_identities`, including project password hashes and reset-required state, but never copy Supabase Auth password hashes or JWT sessions.
- Exclude `public.auth_email_tokens` and `public.auth_sessions`; the domestic target starts with both tables empty.
- Do not transfer Supabase system schemas, Storage internals, RLS policies, or object binaries.
- Archives contain sensitive data: create directories with mode `0700`, files with mode `0600`, and never commit archive output.
- Import only into a target with migrations `0001` and `0002` applied and all 26 target data tables empty.
- Do not create a dual-write path or change production `DATA_BACKEND=supabase`.
- Keep `PAYMENT_PROVIDER=mock`; payment/refund/share rows are historical or offline records only.

---

### Task 1: Define the Transfer Catalog and Canonical Archive Contract

**Files:**
- Create: `scripts/domestic-db/lib/data-catalog.mjs`
- Create: `scripts/domestic-db/lib/data-archive.mjs`
- Create: `tests/unit/database/domestic-data-archive.test.ts`

**Interfaces:**
- Produces: `TRANSFER_TABLES`, `EXCLUDED_TABLES`, `quoteIdentifier()`, `readTableShape()`, `buildPageQuery()`, `scanTable()`, `readArchiveMetadata()`, and `verifyArchiveFiles()`.
- Archive version: integer `1`; table files: `<table>.jsonl`; metadata file: `manifest.json`.

- [x] Write a failing test requiring this exact topological order and key map:

```text
auth_identities:id
profiles:id
user_roles:user_id,role
developer_profiles:user_id
demands:id
demand_attachments:id
quotes:id
orders:id
order_messages:id
order_attachments:id
deliveries:id
order_status_history:id
supplement_orders:id
payments:id
refunds:id
profit_shares:id
reviews:id
disputes:id
dispute_evidence:id
audit_logs:id
notifications:id
products:id
product_secrets:product_id
product_purchases:id
```

- [x] Verify RED with:

```bash
corepack pnpm exec vitest run tests/unit/database/domestic-data-archive.test.ts
```

Expected: import failure because the catalog module does not exist.

- [x] Implement identifier quoting and schema introspection. `readTableShape(client, table)` must return every non-generated column in ordinal order with `columnName`, `dataType`, `udtName`, `isIdentity`, and `ordinalPosition`; reject a missing table or key column.

- [x] Implement keyset pagination. `buildPageQuery()` must order and compare primary-key columns as text tuples, select every archive value as `column::text`, and return JSON arrays so JavaScript never parses PostgreSQL numeric values.

- [x] Implement `scanTable(client, table, onRow)` with page size `500`. Incrementally calculate:

```text
rowCount
primaryKeySha256 = sha256(each canonical key JSON + newline)
stableFieldsSha256 = sha256(each canonical full-row JSON + newline)
```

- [x] Implement archive metadata validation. Require archive version `1`, the exact 24-table catalog, no duplicate/missing table, matching key columns, safe relative file names, and a 64-character lowercase SHA-256 for each file and digest.

- [x] Verify GREEN and commit:

```bash
corepack pnpm exec vitest run tests/unit/database/domestic-data-archive.test.ts
git add scripts/domestic-db/lib/data-catalog.mjs scripts/domestic-db/lib/data-archive.mjs tests/unit/database/domestic-data-archive.test.ts
git commit -m "feat(db): define domestic data archive"
```

### Task 2: Implement Read-Only Snapshot Export

**Files:**
- Create: `scripts/domestic-db/export-data.mjs`
- Modify: `package.json`
- Modify: `tests/unit/database/domestic-data-archive.test.ts`

**Interfaces:**
- Consumes: `SOURCE_DATABASE_URL`, `SOURCE_EXPECTED_DATABASE`, `--confirm-read-only-source`, and `--output <directory>`.
- Produces: an atomically renamed archive directory containing 24 JSONL files and `manifest.json`.

- [x] Add failing tests proving missing confirmation, expected-database mismatch, existing output, unsafe filename, and a non-read-only transaction are rejected before row export.

- [x] Implement preflight target validation against both the URL database and `select current_database()`.

- [x] Create `<output>.partial-<pid>` with `0700`, begin `REPEATABLE READ READ ONLY`, verify every catalog table/column/key, and export each row directly to a `0600` JSONL stream while calculating file/key/stable-field SHA-256 values.

- [x] Exclude token/session tables and record them in `manifest.json`. Write metadata only after every file closes and `COMMIT` succeeds; rename the partial directory to the requested output only after all checks pass. On failure, rollback and remove the partial directory.

- [x] Add package command and verify:

```json
"db:domestic:export-data": "node scripts/domestic-db/export-data.mjs"
```

```bash
corepack pnpm exec vitest run tests/unit/database/domestic-data-archive.test.ts
git add package.json scripts/domestic-db/export-data.mjs tests/unit/database/domestic-data-archive.test.ts
git commit -m "feat(db): export read-only domestic archive"
```

### Task 3: Implement Empty-Target Atomic Import

**Files:**
- Create: `scripts/domestic-db/import-data.mjs`
- Modify: `package.json`
- Modify: `tests/unit/database/domestic-data-archive.test.ts`

**Interfaces:**
- Consumes: `DOMESTIC_DATABASE_URL`, `DOMESTIC_EXPECTED_DATABASE`, `--confirm-empty-target`, and `--archive <directory>`.
- Produces: one committed target transaction or no imported rows.

- [x] Add failing tests for archive checksum mismatch, target column/type drift, non-empty durable table, non-empty token/session table, missing `0001`/`0002`, malformed JSONL, and batch rollback.

- [x] Verify every archive file SHA-256 before opening the target connection. After connecting, `SET ROLE mshcode_migrator`, acquire advisory lock `mshcode_domestic_data_import`, and require migration versions `0001` and `0002` with recorded checksums.

- [x] Begin one transaction and require all 26 data tables to have count zero. Compare archive columns/types against target introspection exactly.

- [x] Stream each JSONL file in catalog order with `readline`; parse only arrays of string/null values; insert parameterized batches of at most 250 rows. Use `OVERRIDING SYSTEM VALUE` only for tables with identity columns.

- [x] Reset every identity sequence to its imported maximum, verify each imported table count against the archive, and require token/session counts remain zero before commit. On any error, rollback and preserve the original failure while releasing lock/client/pool.

- [x] Add package command and verify:

```json
"db:domestic:import-data": "node scripts/domestic-db/import-data.mjs"
```

```bash
corepack pnpm exec vitest run tests/unit/database/domestic-data-archive.test.ts
git add package.json scripts/domestic-db/import-data.mjs tests/unit/database/domestic-data-archive.test.ts
git commit -m "feat(db): import domestic data archive"
```

### Task 4: Verify Digests and Foreign Keys in a Two-Database Rehearsal

**Files:**
- Create: `scripts/domestic-db/verify-data.mjs`
- Create: `scripts/domestic-db/domestic-data-fixture.sql`
- Create: `scripts/run-domestic-data-rehearsal.mjs`
- Create: `tests/integration/database/domestic-data-transfer.test.ts`
- Create: `docs/deployment/domestic-data-transfer-runbook.md`
- Create: `docs/agent-handoffs/2026-07-12-codex-domestic-data-transfer-validation.md`
- Modify: `package.json`

**Interfaces:**
- `verify-data.mjs` consumes the target URL/expected database, `--archive`, and `--confirm-domestic-target`.
- Rehearsal creates `mshcode_domestic_source_test` and `mshcode_domestic_target_test` in one disposable PostgreSQL 17 container.

- [x] Implement target verification in `REPEATABLE READ READ ONLY`: rescan each table and require exact row count, primary-key SHA-256, and all-column stable SHA-256 from the archive.

- [x] Dynamically read all `pg_constraint.contype='f'` relationships in `public`, resolve child/parent column arrays through `pg_attribute`, and require every orphan query count to be zero.

- [x] Build a synthetic fixture covering identities/profiles/roles, developer profile, demand/attachment/quote/order collaboration, historical mock payment/refund/share, review/dispute/evidence, audit/notification, and product/secret/purchase. Use no real email, password, token, session, or object binary.

- [x] Implement the two-database rehearsal: initialize source Schema and fixture, initialize target roles/Schema, export source, import target, verify target, assert token/session tables are empty, deliberately alter one target stable value and require digest verification to fail, restore the value, and verify again.

- [x] Add package commands:

```json
"db:domestic:verify-data": "node scripts/domestic-db/verify-data.mjs",
"db:domestic:rehearse-data": "node scripts/run-domestic-data-rehearsal.mjs"
```

- [x] Run final verification:

```bash
corepack pnpm run db:domestic:rehearse-data
DATA_BACKEND=supabase corepack pnpm lint
DATA_BACKEND=supabase corepack pnpm typecheck
DATA_BACKEND=supabase corepack pnpm test
DATA_BACKEND=supabase corepack pnpm build
git diff --check
```

- [x] Document that production export/import remains unexecuted, archive storage must be encrypted and deleted after the 30-day recovery policy, and any mismatch stops cutover. Commit:

```bash
git add package.json scripts/domestic-db scripts/run-domestic-data-rehearsal.mjs tests/integration/database/domestic-data-transfer.test.ts docs/deployment/domestic-data-transfer-runbook.md docs/agent-handoffs/2026-07-12-codex-domestic-data-transfer-validation.md
git commit -m "test(db): rehearse domestic data transfer"
```

## Plan Self-Review

- Coverage: read-only source, exact archive contract, empty-target atomic import, row/key/stable digests, dynamic orphan checks, and a two-database rehearsal are all assigned.
- Precision: the 24 transferred tables, two excluded tables, page/batch sizes, environment names, flags, archive modes, digest algorithm, and transaction levels are explicit.
- Safety: no production operation, deployment, backend switch, object migration, payment activation, or secret persistence is included.
