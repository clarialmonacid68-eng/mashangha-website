#!/usr/bin/env node

import path from "node:path";
import { pathToFileURL } from "node:url";

import { Pool } from "pg";

import {
  quoteIdentifier,
  readArchiveMetadata,
  readTableShape,
  scanTable,
  verifyArchiveFiles,
} from "./lib/data-archive.mjs";
import { EXCLUDED_TABLES, TRANSFER_TABLES } from "./lib/data-catalog.mjs";

function verifyError(code, detail) {
  return new Error(detail ? `${code}:${detail}` : code);
}

function databaseNameFromUrl(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw verifyError("domestic_verify_database_url_invalid");
  }
  if (!new Set(["postgres:", "postgresql:"]).has(url.protocol)) {
    throw verifyError("domestic_verify_database_url_invalid");
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!database || database.includes("/")) {
    throw verifyError("domestic_verify_database_url_invalid");
  }
  return database;
}

export function assertDomesticVerificationTarget(config, actualDatabase) {
  if (config.confirmed !== true) {
    throw verifyError("domestic_verify_confirmation_required");
  }
  if (!config.expectedDatabase) {
    throw verifyError("domestic_verify_expected_database_required");
  }
  if (!config.databaseUrl) {
    throw verifyError("domestic_verify_database_url_required");
  }
  if (databaseNameFromUrl(config.databaseUrl) !== config.expectedDatabase) {
    throw verifyError("domestic_verify_database_mismatch");
  }
  if (
    actualDatabase !== undefined &&
    actualDatabase !== config.expectedDatabase
  ) {
    throw verifyError("domestic_verify_database_mismatch");
  }
}

export function parseVerifyArguments(args) {
  let archiveDirectory;
  let confirmed = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--confirm-domestic-target") {
      confirmed = true;
      continue;
    }
    if (argument === "--archive") {
      archiveDirectory = args[index + 1];
      if (!archiveDirectory || archiveDirectory.startsWith("--")) {
        throw verifyError("domestic_verify_archive_required");
      }
      index += 1;
      continue;
    }
    throw verifyError("domestic_verify_argument_invalid", argument);
  }

  if (!archiveDirectory) {
    throw verifyError("domestic_verify_archive_required");
  }
  return { archiveDirectory, confirmed };
}

export function assertTableDigest(expected, actual) {
  if (actual.rowCount !== expected.rowCount) {
    throw verifyError(
      "domestic_verify_row_count_mismatch",
      `${expected.name}:${actual.rowCount}:${expected.rowCount}`,
    );
  }
  if (actual.primaryKeySha256 !== expected.primaryKeySha256) {
    throw verifyError("domestic_verify_primary_key_digest_mismatch", expected.name);
  }
  if (actual.stableFieldsSha256 !== expected.stableFieldsSha256) {
    throw verifyError("domestic_verify_stable_fields_digest_mismatch", expected.name);
  }
}

export function buildForeignKeyOrphanQuery(foreignKey) {
  const {
    childColumns,
    childTable,
    parentColumns,
    parentTable,
  } = foreignKey;
  if (
    !Array.isArray(childColumns) ||
    childColumns.length === 0 ||
    !Array.isArray(parentColumns) ||
    childColumns.length !== parentColumns.length
  ) {
    throw verifyError("domestic_verify_foreign_key_shape_invalid");
  }

  const childName = quoteIdentifier(childTable);
  const parentName = quoteIdentifier(parentTable);
  const present = childColumns
    .map((column) => `child.${quoteIdentifier(column)} is not null`)
    .join(" and ");
  const match = childColumns
    .map(
      (column, index) =>
        `parent.${quoteIdentifier(parentColumns[index])} = child.${quoteIdentifier(column)}`,
    )
    .join(" and ");

  return `
    select count(*)::text as orphan_count
    from public.${childName} as child
    where ${present}
      and not exists (
        select 1
        from public.${parentName} as parent
        where ${match}
      )
  `;
}

async function readForeignKeys(client) {
  const result = await client.query(`
    select
      constraint_record.conname as constraint_name,
      child.relname as child_table,
      parent.relname as parent_table,
      array_agg(child_attribute.attname::text order by position.ordinality) as child_columns,
      array_agg(parent_attribute.attname::text order by position.ordinality) as parent_columns
    from pg_constraint as constraint_record
    join pg_class as child on child.oid = constraint_record.conrelid
    join pg_namespace as child_namespace on child_namespace.oid = child.relnamespace
    join pg_class as parent on parent.oid = constraint_record.confrelid
    join lateral generate_subscripts(constraint_record.conkey, 1)
      with ordinality as position(subscript, ordinality) on true
    join pg_attribute as child_attribute
      on child_attribute.attrelid = child.oid
      and child_attribute.attnum = constraint_record.conkey[position.subscript]
    join pg_attribute as parent_attribute
      on parent_attribute.attrelid = parent.oid
      and parent_attribute.attnum = constraint_record.confkey[position.subscript]
    where constraint_record.contype = 'f'
      and child_namespace.nspname = 'public'
    group by constraint_record.conname, child.relname, parent.relname
    order by child.relname, constraint_record.conname
  `);

  return result.rows.map((row) => ({
    childColumns: row.child_columns,
    childTable: row.child_table,
    constraintName: row.constraint_name,
    parentColumns: row.parent_columns,
    parentTable: row.parent_table,
  }));
}

export async function verifyDomesticArchive(options, dependencies = {}) {
  assertDomesticVerificationTarget(options);
  const archiveDirectory = path.resolve(options.archiveDirectory);
  const manifest = await readArchiveMetadata(archiveDirectory);
  await verifyArchiveFiles(archiveDirectory, manifest);

  const poolFactory =
    dependencies.poolFactory ??
    (() => new Pool({ connectionString: options.databaseUrl, max: 1 }));
  const pool = poolFactory(options.databaseUrl);
  let client;
  let transactionStarted = false;
  let operationError;

  try {
    client = await pool.connect();
    await client.query("set role mshcode_migrator");
    await client.query("begin isolation level repeatable read read only");
    transactionStarted = true;

    const database = await client.query("select current_database() as database");
    assertDomesticVerificationTarget(options, database.rows[0]?.database);
    const readOnly = await client.query("show transaction_read_only");
    if (readOnly.rows[0]?.transaction_read_only !== "on") {
      throw verifyError("domestic_verify_transaction_not_read_only");
    }

    for (const expected of manifest.tables) {
      const catalogTable = TRANSFER_TABLES.find(
        ({ name }) => name === expected.name,
      );
      const shape = await readTableShape(client, catalogTable);
      const actual = await scanTable(client, shape);
      assertTableDigest(expected, actual);
    }

    for (const table of EXCLUDED_TABLES) {
      const result = await client.query(
        `select count(*)::text as count from public.${quoteIdentifier(table)}`,
      );
      if (result.rows[0]?.count !== "0") {
        throw verifyError(
          "domestic_verify_excluded_table_not_empty",
          `${table}:${result.rows[0]?.count}`,
        );
      }
    }

    const foreignKeys = await readForeignKeys(client);
    for (const foreignKey of foreignKeys) {
      const result = await client.query(buildForeignKeyOrphanQuery(foreignKey));
      if (result.rows[0]?.orphan_count !== "0") {
        throw verifyError(
          "domestic_verify_foreign_key_orphans",
          `${foreignKey.constraintName}:${result.rows[0]?.orphan_count}`,
        );
      }
    }

    await client.query("commit");
    transactionStarted = false;
    return { foreignKeyCount: foreignKeys.length, tableCount: manifest.tables.length };
  } catch (error) {
    operationError = error;
    if (transactionStarted && client) {
      await client.query("rollback").catch(() => undefined);
    }
    throw error;
  } finally {
    try {
      client?.release();
    } catch (error) {
      if (!operationError) throw error;
    } finally {
      try {
        await pool.end();
      } catch (error) {
        if (!operationError) throw error;
      }
    }
  }
}

async function runCli() {
  const parsed = parseVerifyArguments(process.argv.slice(2));
  const result = await verifyDomesticArchive({
    ...parsed,
    databaseUrl: process.env.DOMESTIC_DATABASE_URL,
    expectedDatabase: process.env.DOMESTIC_EXPECTED_DATABASE,
  });
  console.log(
    `domestic_archive_verified:tables=${result.tableCount}:foreign_keys=${result.foreignKeyCount}`,
  );
}

const entryPoint = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : undefined;
if (entryPoint === import.meta.url) {
  runCli().catch((error) => {
    console.error(error instanceof Error ? error.message : "domestic_verify_failed");
    process.exitCode = 1;
  });
}
