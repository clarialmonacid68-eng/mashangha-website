#!/usr/bin/env node

import { createReadStream } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

import { Pool } from "pg";

import {
  quoteIdentifier,
  readArchiveMetadata,
  readTableShape,
  verifyArchiveFiles,
} from "./lib/data-archive.mjs";
import { EXCLUDED_TABLES, TRANSFER_TABLES } from "./lib/data-catalog.mjs";
import {
  discoverMigrations,
  validateAppliedChecksum,
} from "./lib/migrations.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(__dirname, "../..");
const migrationDirectory = path.join(rootDirectory, "database/domestic/migrations");
const migrationLockSql =
  "select pg_advisory_lock(hashtextextended('mshcode_domestic_migrations', 0))";
const migrationUnlockSql =
  "select pg_advisory_unlock(hashtextextended('mshcode_domestic_migrations', 0))";
const importLockSql =
  "select pg_advisory_lock(hashtextextended('mshcode_domestic_data_import', 0))";
const importUnlockSql =
  "select pg_advisory_unlock(hashtextextended('mshcode_domestic_data_import', 0))";

function importError(code, detail) {
  return new Error(detail ? `${code}:${detail}` : code);
}

function databaseNameFromUrl(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw importError("domestic_import_database_url_invalid");
  }
  if (!new Set(["postgres:", "postgresql:"]).has(url.protocol)) {
    throw importError("domestic_import_database_url_invalid");
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!database || database.includes("/")) {
    throw importError("domestic_import_database_url_invalid");
  }
  return database;
}

export function assertDomesticImportTarget(config, actualDatabase) {
  if (config.confirmed !== true) {
    throw importError("domestic_import_confirmation_required");
  }
  if (!config.expectedDatabase) {
    throw importError("domestic_import_expected_database_required");
  }
  if (!config.databaseUrl) {
    throw importError("domestic_import_database_url_required");
  }
  if (databaseNameFromUrl(config.databaseUrl) !== config.expectedDatabase) {
    throw importError("domestic_import_database_mismatch");
  }
  if (
    actualDatabase !== undefined &&
    actualDatabase !== config.expectedDatabase
  ) {
    throw importError("domestic_import_database_mismatch");
  }
}

export function parseImportArguments(args) {
  let archiveDirectory;
  let confirmed = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--confirm-empty-target") {
      confirmed = true;
      continue;
    }
    if (argument === "--archive") {
      archiveDirectory = args[index + 1];
      if (!archiveDirectory || archiveDirectory.startsWith("--")) {
        throw importError("domestic_import_archive_required");
      }
      index += 1;
      continue;
    }
    throw importError("domestic_import_argument_invalid", argument);
  }

  if (!archiveDirectory) {
    throw importError("domestic_import_archive_required");
  }
  return { archiveDirectory, confirmed };
}

export function assertRequiredMigrations(appliedRows, migrations) {
  const appliedByVersion = new Map(
    appliedRows.map((migration) => [migration.version, migration]),
  );
  for (const expected of migrations.filter(({ version }) =>
    new Set(["0001", "0002"]).has(version),
  )) {
    const applied = appliedByVersion.get(expected.version);
    if (!applied) {
      throw importError("domestic_import_required_migration_missing", expected.version);
    }
    validateAppliedChecksum(applied, expected);
  }
}

export function assertTargetTablesEmpty(countRows) {
  for (const row of countRows) {
    if (row.count !== "0") {
      throw importError(
        "domestic_import_target_not_empty",
        `${row.table_name}:${row.count}`,
      );
    }
  }
}

export function validateImportTableShape(archiveTable, targetShape) {
  if (
    archiveTable.name !== targetShape.name ||
    archiveTable.columns.length !== targetShape.columns.length
  ) {
    throw importError("domestic_import_table_shape_mismatch", archiveTable.name);
  }

  for (const [index, archiveColumn] of archiveTable.columns.entries()) {
    const targetColumn = targetShape.columns[index];
    if (
      !targetColumn ||
      archiveColumn.columnName !== targetColumn.columnName ||
      archiveColumn.dataType !== targetColumn.dataType ||
      archiveColumn.udtName !== targetColumn.udtName ||
      archiveColumn.isIdentity !== targetColumn.isIdentity ||
      archiveColumn.ordinalPosition !== targetColumn.ordinalPosition
    ) {
      throw importError(
        "domestic_import_table_shape_mismatch",
        `${archiveTable.name}:${archiveColumn.columnName}`,
      );
    }
  }
}

export function parseArchiveRow(line, columnCount, tableName) {
  let values;
  try {
    values = JSON.parse(line);
  } catch {
    throw importError("domestic_import_row_json_invalid", tableName);
  }
  if (!Array.isArray(values) || values.length !== columnCount) {
    throw importError("domestic_import_row_shape_invalid", tableName);
  }
  if (values.some((value) => value !== null && typeof value !== "string")) {
    throw importError("domestic_import_row_value_invalid", tableName);
  }
  return values;
}

export function buildInsertQuery(table, rows) {
  if (rows.length === 0) {
    throw importError("domestic_import_batch_empty", table.name);
  }
  const width = table.columns.length;
  if (rows.some((row) => row.length !== width)) {
    throw importError("domestic_import_row_shape_invalid", table.name);
  }

  const values = rows.flat();
  const groups = rows.map((_, rowIndex) => {
    const offset = rowIndex * width;
    return `(${table.columns
      .map((__, columnIndex) => `$${offset + columnIndex + 1}`)
      .join(", ")})`;
  });
  const override = table.columns.some(({ isIdentity }) => isIdentity)
    ? " overriding system value"
    : "";
  return {
    text: `insert into public.${quoteIdentifier(table.name)} (${table.columns
      .map(({ columnName }) => quoteIdentifier(columnName))
      .join(", ")})${override} values ${groups.join(", ")}`,
    values,
  };
}

async function targetTableCounts(client) {
  const tables = [...TRANSFER_TABLES.map(({ name }) => name), ...EXCLUDED_TABLES];
  const counts = [];
  for (const table of tables) {
    const result = await client.query(
      `select count(*)::text as count from public.${quoteIdentifier(table)}`,
    );
    counts.push({ count: result.rows[0].count, table_name: table });
  }
  return counts;
}

async function importTable(client, archiveDirectory, table) {
  const input = createReadStream(path.join(archiveDirectory, table.file), {
    encoding: "utf8",
  });
  const lines = readline.createInterface({ crlfDelay: Infinity, input });
  let batch = [];
  let importedRows = 0;

  for await (const line of lines) {
    batch.push(parseArchiveRow(line, table.columns.length, table.name));
    if (batch.length === 250) {
      await client.query(buildInsertQuery(table, batch));
      importedRows += batch.length;
      batch = [];
    }
  }
  if (batch.length > 0) {
    await client.query(buildInsertQuery(table, batch));
    importedRows += batch.length;
  }
  if (importedRows !== table.rowCount) {
    throw importError(
      "domestic_import_archive_row_count_mismatch",
      `${table.name}:${importedRows}:${table.rowCount}`,
    );
  }
}

async function resetIdentitySequences(client, table) {
  for (const column of table.columns.filter(({ isIdentity }) => isIdentity)) {
    const relation = `public.${table.name}`;
    const sequenceResult = await client.query(
      "select pg_get_serial_sequence($1, $2) as sequence_name",
      [relation, column.columnName],
    );
    const sequence = sequenceResult.rows[0]?.sequence_name;
    if (!sequence) {
      throw importError(
        "domestic_import_identity_sequence_missing",
        `${table.name}:${column.columnName}`,
      );
    }
    const bounds = await client.query(`
      select
        count(*)::text as row_count,
        coalesce(max(${quoteIdentifier(column.columnName)}), 1)::text as max_value
      from public.${quoteIdentifier(table.name)}
    `);
    await client.query("select setval($1::regclass, $2::bigint, $3::boolean)", [
      sequence,
      bounds.rows[0].max_value,
      bounds.rows[0].row_count !== "0",
    ]);
  }
}

export async function importDomesticArchive(options, dependencies = {}) {
  assertDomesticImportTarget(options);
  const archiveDirectory = path.resolve(options.archiveDirectory);
  const manifest = await readArchiveMetadata(archiveDirectory);
  await verifyArchiveFiles(archiveDirectory, manifest);

  const migrations = discoverMigrations(
    dependencies.migrationDirectory ?? migrationDirectory,
  );
  const poolFactory =
    dependencies.poolFactory ??
    (() => new Pool({ connectionString: options.databaseUrl, max: 1 }));
  const pool = poolFactory(options.databaseUrl);
  let client;
  let migrationLocked = false;
  let importLocked = false;
  let transactionAttempted = false;
  let operationError;

  try {
    client = await pool.connect();
    await client.query("set role mshcode_migrator");
    await client.query(migrationLockSql);
    migrationLocked = true;
    await client.query(importLockSql);
    importLocked = true;

    const database = await client.query("select current_database() as database");
    assertDomesticImportTarget(options, database.rows[0]?.database);
    const applied = await client.query(`
      select version, filename, checksum_sha256
      from public.domestic_schema_migrations
      where version in ('0001', '0002')
      order by version
    `);
    assertRequiredMigrations(applied.rows, migrations);

    transactionAttempted = true;
    await client.query("begin");
    const allTables = [
      ...TRANSFER_TABLES.map(({ name }) => name),
      ...EXCLUDED_TABLES,
    ];
    await client.query(
      `lock table ${allTables
        .map((name) => `public.${quoteIdentifier(name)}`)
        .join(", ")} in access exclusive mode`,
    );
    assertTargetTablesEmpty(await targetTableCounts(client));

    for (const archiveTable of manifest.tables) {
      const catalogTable = TRANSFER_TABLES.find(
        ({ name }) => name === archiveTable.name,
      );
      const targetShape = await readTableShape(client, catalogTable);
      validateImportTableShape(archiveTable, targetShape);
      await importTable(client, archiveDirectory, archiveTable);
      await resetIdentitySequences(client, archiveTable);
      const count = await client.query(
        `select count(*)::text as count from public.${quoteIdentifier(archiveTable.name)}`,
      );
      if (count.rows[0].count !== String(archiveTable.rowCount)) {
        throw importError(
          "domestic_import_target_row_count_mismatch",
          archiveTable.name,
        );
      }
    }

    const excludedCounts = await targetTableCounts(client);
    assertTargetTablesEmpty(
      excludedCounts.filter(({ table_name }) => EXCLUDED_TABLES.includes(table_name)),
    );
    await client.query("commit");
    transactionAttempted = false;
    return manifest;
  } catch (error) {
    operationError = error;
    if (transactionAttempted && client) {
      await client.query("rollback").catch(() => undefined);
    }
    throw error;
  } finally {
    let cleanupError;
    if (client) {
      if (importLocked) {
        try {
          await client.query(importUnlockSql);
        } catch (error) {
          cleanupError ??= error;
        }
      }
      if (migrationLocked) {
        try {
          await client.query(migrationUnlockSql);
        } catch (error) {
          cleanupError ??= error;
        }
      }
      try {
        client.release();
      } catch (error) {
        cleanupError ??= error;
      }
    }
    try {
      await pool.end();
    } catch (error) {
      cleanupError ??= error;
    }
    if (!operationError && cleanupError) {
      throw cleanupError;
    }
  }
}

async function runCli() {
  const parsed = parseImportArguments(process.argv.slice(2));
  const manifest = await importDomesticArchive({
    ...parsed,
    databaseUrl: process.env.DOMESTIC_DATABASE_URL,
    expectedDatabase: process.env.DOMESTIC_EXPECTED_DATABASE,
  });
  console.log(`domestic_archive_imported:${manifest.tables.length}`);
}

const entryPoint = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : undefined;
if (entryPoint === import.meta.url) {
  runCli().catch((error) => {
    console.error(error instanceof Error ? error.message : "domestic_import_failed");
    process.exitCode = 1;
  });
}
