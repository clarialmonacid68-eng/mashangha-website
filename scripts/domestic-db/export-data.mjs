#!/usr/bin/env node

import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmod,
  lstat,
  mkdir,
  open,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { finished } from "node:stream/promises";
import { pathToFileURL } from "node:url";

import { Pool } from "pg";

import { readTableShape, scanTable } from "./lib/data-archive.mjs";
import { EXCLUDED_TABLES, TRANSFER_TABLES } from "./lib/data-catalog.mjs";

function sourceError(code, detail) {
  return new Error(detail ? `${code}:${detail}` : code);
}

function databaseNameFromUrl(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw sourceError("domestic_source_database_url_invalid");
  }

  if (!new Set(["postgres:", "postgresql:"]).has(url.protocol)) {
    throw sourceError("domestic_source_database_url_invalid");
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!database || database.includes("/")) {
    throw sourceError("domestic_source_database_url_invalid");
  }
  return database;
}

export function assertReadOnlySource(config, actualDatabase) {
  if (config.confirmed !== true) {
    throw sourceError("domestic_source_confirmation_required");
  }
  if (!config.expectedDatabase) {
    throw sourceError("domestic_source_expected_database_required");
  }
  if (!config.databaseUrl) {
    throw sourceError("domestic_source_database_url_required");
  }
  if (databaseNameFromUrl(config.databaseUrl) !== config.expectedDatabase) {
    throw sourceError("domestic_source_database_mismatch");
  }
  if (
    actualDatabase !== undefined &&
    actualDatabase !== config.expectedDatabase
  ) {
    throw sourceError("domestic_source_database_mismatch");
  }
}

export function parseExportArguments(args) {
  let confirmed = false;
  let outputDirectory;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--confirm-read-only-source") {
      confirmed = true;
      continue;
    }
    if (argument === "--output") {
      outputDirectory = args[index + 1];
      if (!outputDirectory || outputDirectory.startsWith("--")) {
        throw sourceError("domestic_source_output_required");
      }
      index += 1;
      continue;
    }
    throw sourceError("domestic_source_argument_invalid", argument);
  }

  if (!outputDirectory) {
    throw sourceError("domestic_source_output_required");
  }

  return { confirmed, outputDirectory };
}

async function pathExists(value) {
  try {
    await lstat(value);
    return true;
  } catch (error) {
    if (error && error.code === "ENOENT") return false;
    throw error;
  }
}

async function writeTableFile(client, shape, filePath) {
  const handle = await open(filePath, "wx", 0o600);
  const stream = handle.createWriteStream({ encoding: "utf8" });
  const fileHash = createHash("sha256");

  try {
    const scan = await scanTable(client, shape, async (rowJson) => {
      const line = `${rowJson}\n`;
      fileHash.update(line);
      if (!stream.write(line)) {
        await once(stream, "drain");
      }
    });
    stream.end();
    await finished(stream);
    return { ...scan, fileSha256: fileHash.digest("hex") };
  } catch (error) {
    stream.destroy();
    await handle.close().catch(() => undefined);
    throw error;
  }
}

export async function exportDomesticArchive(options, dependencies = {}) {
  assertReadOnlySource(options);

  const outputDirectory = path.resolve(options.outputDirectory);
  if (await pathExists(outputDirectory)) {
    throw sourceError("domestic_source_output_exists");
  }

  const parentDirectory = path.dirname(outputDirectory);
  await mkdir(parentDirectory, { mode: 0o700, recursive: true });
  const partialDirectory = `${outputDirectory}.partial-${process.pid}-${Date.now()}`;
  await mkdir(partialDirectory, { mode: 0o700 });
  await chmod(partialDirectory, 0o700);

  const poolFactory =
    dependencies.poolFactory ??
    (() => new Pool({ connectionString: options.databaseUrl, max: 1 }));
  const pool = poolFactory(options.databaseUrl);
  let client;
  let transactionStarted = false;
  let operationError;

  try {
    client = await pool.connect();
    await client.query("begin isolation level repeatable read read only");
    transactionStarted = true;

    const databaseResult = await client.query(
      "select current_database() as database",
    );
    assertReadOnlySource(options, databaseResult.rows[0]?.database);
    const readOnly = await client.query("show transaction_read_only");
    if (readOnly.rows[0]?.transaction_read_only !== "on") {
      throw sourceError("domestic_source_transaction_not_read_only");
    }

    const tables = [];
    for (const table of TRANSFER_TABLES) {
      const shape = await readTableShape(client, table);
      const file = `${table.name}.jsonl`;
      const result = await writeTableFile(
        client,
        shape,
        path.join(partialDirectory, file),
      );
      tables.push({
        columns: shape.columns,
        file,
        fileSha256: result.fileSha256,
        keyColumns: shape.keyColumns,
        name: shape.name,
        primaryKeySha256: result.primaryKeySha256,
        rowCount: result.rowCount,
        stableFieldsSha256: result.stableFieldsSha256,
      });
    }

    const manifest = {
      archiveVersion: 1,
      createdAt: new Date().toISOString(),
      excludedTables: [...EXCLUDED_TABLES],
      sourceDatabase: options.expectedDatabase,
      tables,
    };
    await writeFile(
      path.join(partialDirectory, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { flag: "wx", mode: 0o600 },
    );
    await client.query("commit");
    transactionStarted = false;
    await rename(partialDirectory, outputDirectory);
    return manifest;
  } catch (error) {
    operationError = error;
    if (transactionStarted && client) {
      await client.query("rollback").catch(() => undefined);
    }
    await rm(partialDirectory, { force: true, recursive: true });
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
  const parsed = parseExportArguments(process.argv.slice(2));
  const manifest = await exportDomesticArchive({
    ...parsed,
    databaseUrl: process.env.SOURCE_DATABASE_URL,
    expectedDatabase: process.env.SOURCE_EXPECTED_DATABASE,
  });
  console.log(`domestic_source_archive_created:${manifest.tables.length}`);
}

const entryPoint = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : undefined;
if (entryPoint === import.meta.url) {
  runCli().catch((error) => {
    console.error(error instanceof Error ? error.message : "domestic_source_export_failed");
    process.exitCode = 1;
  });
}
