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
  select table_name as tablename
  from information_schema.tables
  where table_schema = 'public'
    and table_type = 'BASE TABLE'
    and table_name <> 'domestic_schema_migrations';
`;
const appliedMigrationsSql = `
  select version, filename, checksum_sha256
  from public.domestic_schema_migrations
  order by version;
`;
const migrationTableSql =
  "select to_regclass('public.domestic_schema_migrations') as migration_table;";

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

  try {
    client = await pool.connect();
    await client.query("set role mshcode_migrator;");
    await client.query(advisoryLockSql);
    advisoryLockAcquired = true;

    return await callback(client);
  } finally {
    try {
      if (advisoryLockAcquired) {
        await client.query(advisoryUnlockSql);
      }
    } finally {
      try {
        client?.release();
      } finally {
        await pool.end();
      }
    }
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

    validateAppliedMigrations(appliedMigrations, migrations);

    const appliedVersions = new Set(appliedMigrations.map(({ version }) => version));
    const pendingMigrations = migrations.filter(
      ({ version }) => !appliedVersions.has(version),
    );
    const applied = [];

    for (const migration of pendingMigrations) {
      await client.query("begin");

      try {
        await client.query(migration.sql);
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
        applied.push(migration.version);
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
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
