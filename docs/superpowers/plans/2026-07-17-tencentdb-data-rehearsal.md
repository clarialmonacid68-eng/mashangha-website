# TencentDB 数据迁移预演 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不写入生产 Supabase 或变更生产应用的前提下，连续两次将受控生产只读快照导入独立 TencentDB 预演库，并用自动校验证明数据完整性。

**Architecture:** 预演复用现有 Node.js 数据迁移工具。每次使用一个全新的 TencentDB 空数据库、最小权限迁移账号和短期只读源账号；导出归档由 manifest 和 SHA-256 保护，导入在单个事务中完成，验证在只读事务中完成。生产应用、PM2、Nginx、端口 `3000` 和 `DATA_BACKEND=supabase` 始终不变。

**Tech Stack:** PostgreSQL 17/TencentDB for PostgreSQL, Node.js, `pg`, pnpm, versioned SQL migrations, Tencent Cloud console.

## Global Constraints

- 不修改生产 `/var/www/mshcode/app`、PM2 `mshcode`、Nginx、端口 `3000` 或生产环境变量。
- 不向 Supabase 生产库执行写操作；只允许短期最小权限 `SELECT` 源账号和 `REPEATABLE READ READ ONLY` 导出事务。
- 不使用 `mshcode_domestic_test`；每次演练必须新建 `mshcode_domestic_rehearsal_YYYYMMDD_N`。
- 不在终端、日志、Git、聊天、邮件或个人电脑输出数据库 URL、密码、令牌、JSONL 行内容或对象二进制。
- 临时归档目录为 `0700`，归档文件为 `0600`，成功后 30 天内销毁。
- `PAYMENT_PROVIDER=mock` 不变；本计划不迁移 COS 对象，不执行生产切流。
- 只有用户再次明确确认“从生产 Supabase 只读导出到腾讯预演库”后，才能执行任务 5。

---

## File Structure

- Existing: `scripts/domestic-db/export-data.mjs` — 强制源库只读快照，要求 `SOURCE_DATABASE_URL`、`SOURCE_EXPECTED_DATABASE` 与 `--confirm-read-only-source`。
- Existing: `scripts/domestic-db/import-data.mjs` — 验证 checksum、迁移账本和空库后，以单事务导入 24 张表。
- Existing: `scripts/domestic-db/verify-data.mjs` — 核对行数、主键摘要、稳定字段摘要、排除表和外键孤儿。
- Existing: `database/domestic/migrations/` — 目标 Schema 的唯一来源。
- Existing: `docs/deployment/domestic-data-transfer-runbook.md` — 正式窗口运行手册；本计划只使用其预演边界。
- Create during execution, never commit: `/var/lib/mshcode-migration/rehearsals/$RUN_ID/`。
- Create during execution, never commit: `/var/lib/mshcode-migration/reports/$RUN_ID.json`。

## Task 1: Lock the production no-change boundary

**Files:**
- Modify: none.
- Create: `/var/lib/mshcode-migration/rehearsals` and `/var/lib/mshcode-migration/reports`.
- Test: read-only PM2 and port checks.

**Interfaces:**
- Consumes: production PM2 service `mshcode`.
- Produces: an operator preflight record with production PID, port, commit, and no-change declaration.

- [ ] **Step 1: Record process state without changing it**

```bash
pm2 describe mshcode | sed -n '1,120p'
ss -ltnp | rg ':(3000|3001)\b'
```

Expected: `mshcode` is online on `127.0.0.1:3000`. Do not issue restart, reload, delete, or environment-update commands.

- [ ] **Step 2: Confirm legacy production configuration**

```bash
pm2 env mshcode | rg '^(NODE_ENV|DATA_BACKEND|PAYMENT_PROVIDER)='
```

Expected: `NODE_ENV=production`, `DATA_BACKEND=supabase`, and `PAYMENT_PROVIDER=mock`; do not print any secret keys.

- [ ] **Step 3: Create protected operator directories**

```bash
install -d -m 700 /var/lib/mshcode-migration/rehearsals
install -d -m 700 /var/lib/mshcode-migration/reports
stat -c '%a %n' /var/lib/mshcode-migration/rehearsals /var/lib/mshcode-migration/reports
```

Expected: both directories show mode `700`.

- [ ] **Step 4: Commit**

No Git commit. This task creates protected runtime directories only.

## Task 2: Provision the first isolated TencentDB target

**Files:**
- Modify: none.
- Create: TencentDB database `mshcode_domestic_rehearsal_YYYYMMDD_1` and protected `/var/lib/mshcode-migration/rehearsal-1.env`.
- Test: versioned migration and empty-target preflight.

**Interfaces:**
- Consumes: TencentDB private endpoint `10.10.1.14:5432` and owner-controlled administrator access.
- Produces: an empty schema target and a protected migration connection URL in `rehearsal-1.env`.

- [ ] **Step 1: Choose a unique target name**

```bash
REHEARSAL_DB="mshcode_domestic_rehearsal_$(date +%Y%m%d)_1"
echo "$REHEARSAL_DB"
```

Expected: the name differs from `mshcode_domestic_test`.

- [ ] **Step 2: Create the database and scoped roles**

In TencentDB, create exactly `$REHEARSAL_DB`, then create a migration role limited to this database and an application role limited to runtime CRUD. Do not clear, drop, rename, or reuse any existing database.

Store only the migration role connection as `DOMESTIC_MIGRATOR_DATABASE_URL` in `/var/lib/mshcode-migration/rehearsal-1.env`, with:

```bash
chmod 600 /var/lib/mshcode-migration/rehearsal-1.env
stat -c '%a %n' /var/lib/mshcode-migration/rehearsal-1.env
```

Expected: mode `600`; never display the file contents.

- [ ] **Step 3: Apply the target schema**

```bash
set -a
. /var/lib/mshcode-migration/rehearsal-1.env
set +a
DOMESTIC_DATABASE_URL="$DOMESTIC_MIGRATOR_DATABASE_URL" \
DOMESTIC_EXPECTED_DATABASE="$REHEARSAL_DB" \
corepack pnpm run db:domestic:migrate
```

Expected: migrations `0001` and `0002` succeed. Stop on a database mismatch or checksum error.

- [ ] **Step 4: Prove the target is empty before source access**

```bash
DOMESTIC_MIGRATOR_DATABASE_URL="$DOMESTIC_MIGRATOR_DATABASE_URL" \
REHEARSAL_DB="$REHEARSAL_DB" \
node --input-type=module <<'NODE'
import { Pool } from "pg";
import {
  EXCLUDED_TABLES,
  TRANSFER_TABLES,
} from "./scripts/domestic-db/lib/data-catalog.mjs";

const pool = new Pool({
  connectionString: process.env.DOMESTIC_MIGRATOR_DATABASE_URL,
  max: 1,
});
const client = await pool.connect();
try {
  await client.query("set role mshcode_migrator");
  const current = await client.query("select current_database() as database");
  if (current.rows[0]?.database !== process.env.REHEARSAL_DB) {
    throw new Error("rehearsal_target_database_mismatch");
  }
  const tables = [...TRANSFER_TABLES, ...EXCLUDED_TABLES];
  for (const table of tables) {
    const result = await client.query(
      `select count(*)::text as count from public."\${table.name ?? table}"`,
    );
    if (result.rows[0]?.count !== "0") {
      throw new Error(`rehearsal_target_not_empty:\${table.name ?? table}`);
    }
  }
  console.log(`rehearsal_target_empty:tables=\${tables.length}`);
} finally {
  client.release();
  await pool.end();
}
NODE
```

Expected: `rehearsal_target_empty:tables=26`. If nonempty, abandon this database and create another; do not delete selected rows.

- [ ] **Step 5: Commit**

No Git commit. Provisioning is external operational state.

## Task 3: Prove the toolchain with synthetic data first

**Files:**
- Modify: none unless a reproducible script defect is found.
- Test: `tests/unit/database/domestic-data-archive.test.ts`, `tests/integration/database/domestic-data-transfer.test.ts`, and the rehearsal script.

**Interfaces:**
- Consumes: Docker-capable isolated runner and current test fixtures.
- Produces: proof that the same CLI toolchain preserves data and rejects mutation without contacting Supabase or TencentDB.

- [ ] **Step 1: Run focused archive tests**

```bash
corepack pnpm exec vitest run \
  tests/unit/database/domestic-data-archive.test.ts \
  tests/integration/database/domestic-data-transfer.test.ts
```

Expected: every selected test passes, including the deliberately mutated stable-field rejection.

- [ ] **Step 2: Run the full synthetic rehearsal**

```bash
corepack pnpm run db:domestic:rehearse-data
```

Expected output contains:

```text
domestic_data_rehearsal_passed
source=read_only target=atomic counts=matched digests=matched foreign_keys=clean mutation=rejected
```

- [ ] **Step 3: Stop on a test failure**

If either command fails, do not connect to TencentDB or Supabase. Fix the reproducible defect in a separately reviewed change, rerun both commands, then commit the code fix before continuing.

- [ ] **Step 4: Commit**

No Git commit when the current toolchain passes unchanged.

## Task 4: Prepare a short-lived, least-privilege source account

**Files:**
- Modify: none.
- Create: `/var/lib/mshcode-migration/source-readonly.env`, mode `0600`, after a specific owner authorization.
- Test: database privilege checks and exporter guard checks.

**Interfaces:**
- Consumes: owner-controlled Supabase database administration access.
- Produces: a temporary source URL that only has `CONNECT`, schema `USAGE`, and required table `SELECT`.

- [ ] **Step 1: Ask for explicit approval to create the account**

Obtain a current approval for a temporary production Supabase account limited to `CONNECT`, `USAGE`, and `SELECT`. This is a separate authorization; a general migration approval is insufficient.

- [ ] **Step 2: Create and validate the role**

Create the role through the approved database administration channel. Explicitly revoke `CREATE`, `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES`, and `TRIGGER`. Set an expiration matching the rehearsal period.

Expected: privilege checks show `SELECT=true` and every write privilege `false`.

- [ ] **Step 3: Store only protected source credentials**

Store `SOURCE_DATABASE_URL` and `SOURCE_EXPECTED_DATABASE` in the protected source file, then:

```bash
chmod 600 /var/lib/mshcode-migration/source-readonly.env
stat -c '%a %n' /var/lib/mshcode-migration/source-readonly.env
```

Expected: mode `600`; do not use `cat`, `printenv`, or shell tracing.

- [ ] **Step 4: Request the final source-read confirmation**

Immediately before Task 5, obtain exactly: `确认从生产 Supabase 只读导出到腾讯预演库`.

- [ ] **Step 5: Commit**

No Git commit. Credentials and approvals never enter the repository.

## Task 5: Run the first controlled export, import, and verification

**Files:**
- Modify: none.
- Create: one `0700` archive directory and one `0600` sanitized report.
- Test: existing `export-data.mjs`, `import-data.mjs`, and `verify-data.mjs`.

**Interfaces:**
- Consumes: Task 2 empty target, Task 4 source role, and the final confirmation.
- Produces: one verified target and a report containing only safe metadata.

- [ ] **Step 1: Create a unique archive location**

```bash
RUN_ID="rehearsal-$(date -u +%Y%m%dT%H%M%SZ)-1"
ARCHIVE_DIR="/var/lib/mshcode-migration/rehearsals/$RUN_ID"
test ! -e "$ARCHIVE_DIR"
```

Expected: exit status `0`.

- [ ] **Step 2: Export using the enforced read-only transaction**

```bash
set -a
. /var/lib/mshcode-migration/source-readonly.env
set +a
corepack pnpm run db:domestic:export-data -- \
  --confirm-read-only-source \
  --output "$ARCHIVE_DIR"
```

Expected: `domestic_source_archive_created:24`. Any other result stops the run; remove only a failed partial archive and do not retry against a nonempty target.

- [ ] **Step 3: Import into the unique empty target**

```bash
set -a
. /var/lib/mshcode-migration/rehearsal-1.env
set +a
DOMESTIC_DATABASE_URL="$DOMESTIC_MIGRATOR_DATABASE_URL" \
DOMESTIC_EXPECTED_DATABASE="$REHEARSAL_DB" \
corepack pnpm run db:domestic:import-data -- \
  --confirm-empty-target \
  --archive "$ARCHIVE_DIR"
```

Expected: `domestic_archive_imported:24`. On failure, mark the target abandoned and provision another database before a retry.

- [ ] **Step 4: Verify in a read-only target transaction**

```bash
DOMESTIC_DATABASE_URL="$DOMESTIC_MIGRATOR_DATABASE_URL" \
DOMESTIC_EXPECTED_DATABASE="$REHEARSAL_DB" \
corepack pnpm run db:domestic:verify-data -- \
  --confirm-domestic-target \
  --archive "$ARCHIVE_DIR"
```

Expected: output begins with `domestic_archive_verified:tables=24:foreign_keys=` followed by the dynamically discovered foreign-key count. A checksum mismatch, digest mismatch, nonempty excluded table, or orphan record is an immediate stop.

- [ ] **Step 5: Create a sanitized report and destruction schedule**

Record only run ID, UTC timings, target database name, migration versions, manifest SHA-256, table result, foreign key count, source-account expiry, and archive destruction date at UTC plus 30 days. Set report mode `0600`.

- [ ] **Step 6: Commit**

No Git commit. Operational artifacts remain out of Git.

## Task 6: Repeat on a second independent target

**Files:**
- Modify: none.
- Create: `mshcode_domestic_rehearsal_YYYYMMDD_2`, `rehearsal-2.env`, a second archive, and a second sanitized report.
- Test: repeat Tasks 2 through 5 with run suffix `-2`.

**Interfaces:**
- Consumes: an independently empty target and a newly confirmed source read.
- Produces: second repeatability evidence and a duration comparison.

- [ ] **Step 1: Provision a new second target**

Set `REHEARSAL_DB="mshcode_domestic_rehearsal_$(date +%Y%m%d)_2"` and repeat Task 2. Do not clear or reuse the first target.

- [ ] **Step 2: Obtain a new final confirmation**

Immediately before the second source export, request again: `确认从生产 Supabase 只读导出到腾讯预演库`.

- [ ] **Step 3: Repeat export, atomic import, and verification**

Repeat Task 5 with `RUN_ID="rehearsal-$(date -u +%Y%m%dT%H%M%SZ)-2"` and `rehearsal-2.env`.

Expected: all three commands pass and the second report contains only safe metadata.

- [ ] **Step 4: Compare sanitized results**

Compare only migration versions, 24-table result, foreign key count, manifest success, and duration. If either report fails or differs on an integrity result, stop at the rehearsal gate.

- [ ] **Step 5: Commit**

No Git commit unless a reproducible code or documentation correction is required.

## Task 7: Close access and record the decision

**Files:**
- Modify: `docs/agent-handoffs/2026-07-17-codex-tencentdb-data-rehearsal-result.md` only after a pass or conclusively documented failure.
- Test: source-account revocation, artifact permission checks, and Git status.

**Interfaces:**
- Consumes: both sanitized reports and source-account lifecycle state.
- Produces: a reviewed go/no-go result for the next independent migration gate, not production cutover authorization.

- [ ] **Step 1: Revoke the source role after the final export**

Use the approved Supabase administration path to revoke the temporary source account or confirm expiry, then delete `/var/lib/mshcode-migration/source-readonly.env` with the approved host procedure.

Expected: the temporary role can no longer connect.

- [ ] **Step 2: Verify retained artifact boundaries**

```bash
find /var/lib/mshcode-migration/rehearsals -maxdepth 1 -type d -printf '%m %p\n'
find /var/lib/mshcode-migration/reports -maxdepth 1 -type f -printf '%m %p\n'
git status --short
```

Expected: archive directories are `700`, reports are `600`, and Git lists no archive or credential files.

- [ ] **Step 3: Write a sanitized handoff**

Include only run IDs, commit IDs, pass/fail state, elapsed times, migration versions, foreign key count, archive deletion dates, and remaining blockers: COS all-category migration, SES multi-mailbox validation, runtime Supabase removal, and business regression. Exclude credentials, URLs, email addresses, primary keys, and row values.

- [ ] **Step 4: Verify and commit the handoff**

```bash
git diff --check
git add docs/agent-handoffs/2026-07-17-codex-tencentdb-data-rehearsal-result.md
git commit -m "docs(db): record TencentDB rehearsal result"
```

Expected: no whitespace errors and no sensitive content in the commit.

## Plan Self-Review

- Spec coverage: Tasks 1 and 7 protect production and artifacts; Task 2 requires a brand-new empty TencentDB target; Task 3 validates tools before remote use; Task 4 imposes least privilege and a fresh confirmation; Tasks 5 and 6 complete two independent rehearsals.
- Placeholder scan: generated database names and run IDs are runtime identifiers, not undecided work. Credentials intentionally remain in protected operational storage rather than code or documentation.
- Interface consistency: Tasks 2, 5, and 6 use `REHEARSAL_DB`, `DOMESTIC_MIGRATOR_DATABASE_URL`, `DOMESTIC_EXPECTED_DATABASE`, `RUN_ID`, and `ARCHIVE_DIR` consistently. Task 4 exclusively produces `SOURCE_DATABASE_URL` and `SOURCE_EXPECTED_DATABASE`.
