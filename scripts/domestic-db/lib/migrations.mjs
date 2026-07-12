import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const migrationFilenamePattern = /^(\d{4})_([a-z0-9_]+)\.sql$/;
const advisoryLockSql =
  "select pg_advisory_lock(hashtextextended('mshcode_domestic_migrations', 0));";
const advisoryUnlockSql =
  "select pg_advisory_unlock(hashtextextended('mshcode_domestic_migrations', 0));";
const createMigrationTableSql = `
  create table if not exists public.domestic_schema_migrations (
    version text primary key,
    filename text not null unique,
    checksum_sha256 text not null,
    applied_at timestamptz not null default clock_timestamp()
  );
`;
const applicationTablesSql = `
  select relation.relname as tablename
  from pg_catalog.pg_class as relation
  join pg_catalog.pg_namespace as namespace
    on namespace.oid = relation.relnamespace
  where namespace.nspname = 'public'
    and relation.relkind in ('r', 'p')
    and relation.relname <> 'domestic_schema_migrations';
`;
const appliedMigrationsSql = `
  select version, filename, checksum_sha256
  from public.domestic_schema_migrations
  order by version;
`;
const migrationTableSql =
  "select to_regclass('public.domestic_schema_migrations') as migration_table;";
const enforceAppendOnlyLedgerSql = `
  create or replace function public.domestic_schema_migrations_append_only()
  returns trigger
  language plpgsql
  as $$
  begin
    raise exception 'domestic_migration_ledger_append_only';
  end;
  $$;

  drop trigger if exists domestic_schema_migrations_append_only
    on public.domestic_schema_migrations;

  create trigger domestic_schema_migrations_append_only
  before update or delete on public.domestic_schema_migrations
  for each row execute function public.domestic_schema_migrations_append_only();
`;

function migrationError(code, version) {
  return new Error(version ? `${code}:${version}` : code);
}

function databaseNameFromUrl(databaseUrl) {
  let url;

  try {
    url = new URL(databaseUrl);
  } catch {
    throw migrationError("domestic_target_database_url_invalid");
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw migrationError("domestic_target_database_url_invalid");
  }

  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ""));

  if (!databaseName || databaseName.includes("/")) {
    throw migrationError("domestic_target_database_url_invalid");
  }

  return databaseName;
}

function actualDatabaseName(actual) {
  if (typeof actual === "string") {
    return actual;
  }

  return actual?.database ?? actual?.current_database ?? actual?.currentDatabase;
}

export function discoverMigrations(directory) {
  const versions = new Set();
  const migrations = [];

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }

    const match = entry.name.match(migrationFilenamePattern);

    if (!match) {
      if (entry.name.endsWith(".sql")) {
        throw migrationError("domestic_migration_filename_invalid", entry.name);
      }

      continue;
    }

    const [, version] = match;

    if (versions.has(version)) {
      throw migrationError("domestic_migration_version_duplicate", version);
    }

    versions.add(version);
    const migrationPath = path.join(directory, entry.name);
    const sql = readFileSync(migrationPath, "utf8");

    migrations.push({
      checksumSha256: createHash("sha256").update(sql, "utf8").digest("hex"),
      filename: entry.name,
      sql,
      version,
    });
  }

  return migrations.sort((left, right) => left.version.localeCompare(right.version));
}

export function assertDomesticTarget(config, actual) {
  if (config.expectedDatabase && config.databaseUrl) {
    const urlDatabase = databaseNameFromUrl(config.databaseUrl);

    if (urlDatabase !== config.expectedDatabase) {
      throw migrationError("domestic_target_database_mismatch");
    }
  }

  if (
    config.expectedDatabase &&
    actualDatabaseName(actual) !== config.expectedDatabase
  ) {
    throw migrationError("domestic_target_database_mismatch");
  }

  if (config.confirmed !== true) {
    throw migrationError("domestic_target_confirmation_required");
  }

  if (!config.expectedDatabase) {
    throw migrationError("domestic_target_expected_database_required");
  }
}

export function validateAppliedChecksum(applied, migration) {
  if (applied.filename !== migration.filename) {
    throw migrationError("domestic_migration_filename_mismatch", migration.version);
  }

  if (applied.checksum_sha256 !== migration.checksumSha256) {
    throw migrationError("domestic_migration_checksum_mismatch", migration.version);
  }
}

function validateAppliedMigrations(appliedMigrations, migrations) {
  const migrationsByVersion = new Map(
    migrations.map((migration) => [migration.version, migration]),
  );

  for (const applied of appliedMigrations) {
    const migration = migrationsByVersion.get(applied.version);

    if (!migration) {
      throw migrationError("domestic_migration_file_missing", applied.version);
    }

    validateAppliedChecksum(applied, migration);
  }
}

function validateLedgerUnchanged(expectedRows, actualRows) {
  const actualRowsByVersion = new Map(
    actualRows.map((row) => [row.version, row]),
  );

  if (actualRowsByVersion.size !== expectedRows.length) {
    throw migrationError("domestic_migration_ledger_mutation");
  }

  for (const expected of expectedRows) {
    const actual = actualRowsByVersion.get(expected.version);

    if (
      !actual ||
      actual.filename !== expected.filename ||
      actual.checksum_sha256 !== expected.checksum_sha256
    ) {
      throw migrationError("domestic_migration_ledger_mutation", expected.version);
    }
  }
}

async function ensureBaselineIsEmpty(client, appliedMigrations) {
  if (appliedMigrations.length > 0) {
    return;
  }

  const { rows } = await client.query(applicationTablesSql);

  if (rows.length > 0) {
    throw migrationError("domestic_migration_baseline_not_empty");
  }
}

async function withMigrationLock(pool, callback) {
  let client;
  let advisoryLockAcquired = false;
  let operationError;
  let operationResult;
  let cleanupError;

  try {
    client = await pool.connect();
    await client.query("set role mshcode_migrator;");
    await client.query(advisoryLockSql);
    advisoryLockAcquired = true;
    operationResult = await callback(client);
  } catch (error) {
    operationError = error;
  } finally {
    try {
      if (advisoryLockAcquired) {
        await client.query(advisoryUnlockSql);
      }
    } catch (error) {
      cleanupError ??= error;
    }

    try {
      client?.release();
    } catch (error) {
      cleanupError ??= error;
    }

    try {
      await pool.end();
    } catch (error) {
      cleanupError ??= error;
    }
  }

  if (operationError) {
    throw operationError;
  }

  if (cleanupError) {
    throw cleanupError;
  }

  return operationResult;
}

async function applyMigrationTransaction(client, migration, appliedMigrations) {
  try {
    await client.query("begin");
    await client.query(migration.sql);

    const { rows: currentAppliedMigrations } = await client.query(
      appliedMigrationsSql,
    );
    validateLedgerUnchanged(appliedMigrations, currentAppliedMigrations);
    await client.query(enforceAppendOnlyLedgerSql);

    await client.query(
      `
        insert into public.domestic_schema_migrations (
          version,
          filename,
          checksum_sha256
        ) values ($1, $2, $3);
      `,
      [migration.version, migration.filename, migration.checksumSha256],
    );
    await client.query("commit");
  } catch (error) {
    try {
      await client.query("rollback");
    } catch {
      // Preserve the error that caused the rollback attempt.
    }

    throw error;
  }
}

export async function applyMigrations(pool, migrations) {
  return withMigrationLock(pool, async (client) => {
    const { rows: migrationTableRows } = await client.query(migrationTableSql);
    const migrationTableExists = Boolean(migrationTableRows[0]?.migration_table);
    const appliedMigrations = migrationTableExists
      ? (await client.query(appliedMigrationsSql)).rows
      : [];

    await ensureBaselineIsEmpty(client, appliedMigrations);

    if (!migrationTableExists) {
      await client.query(createMigrationTableSql);
    }

    await client.query(enforceAppendOnlyLedgerSql);

    validateAppliedMigrations(appliedMigrations, migrations);

    const appliedVersions = new Set(appliedMigrations.map(({ version }) => version));
    const pendingMigrations = migrations.filter(
      ({ version }) => !appliedVersions.has(version),
    );
    const applied = [];

    for (const migration of pendingMigrations) {
      await applyMigrationTransaction(client, migration, appliedMigrations);
      appliedMigrations.push({
        checksum_sha256: migration.checksumSha256,
        filename: migration.filename,
        version: migration.version,
      });
      applied.push(migration.version);
    }

    return {
      applied,
      pending: [],
    };
  });
}

export async function readMigrationStatus(pool, migrations) {
  return withMigrationLock(pool, async (client) => {
    const table = await client.query(migrationTableSql);
    const appliedMigrations = table.rows[0]?.migration_table
      ? (await client.query(appliedMigrationsSql)).rows
      : [];

    validateAppliedMigrations(appliedMigrations, migrations);
    const appliedVersions = new Set(appliedMigrations.map(({ version }) => version));

    return migrations.map((migration) => ({
      ...migration,
      status: appliedVersions.has(migration.version) ? "applied" : "pending",
    }));
  });
}
