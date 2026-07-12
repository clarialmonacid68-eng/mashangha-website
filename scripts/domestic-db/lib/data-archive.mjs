import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { EXCLUDED_TABLES, TRANSFER_TABLES } from "./data-catalog.mjs";

const identifierPattern = /^[a-z_][a-z0-9_]*$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
const archiveVersion = 1;

function archiveError(code, detail) {
  return new Error(detail ? `${code}:${detail}` : code);
}

export function quoteIdentifier(identifier) {
  if (!identifierPattern.test(identifier)) {
    throw archiveError("domestic_archive_identifier_invalid");
  }

  return `"${identifier}"`;
}

export async function readTableShape(client, table) {
  const result = await client.query(
    `
      select
        column_name,
        data_type,
        udt_name,
        is_identity,
        is_generated,
        ordinal_position
      from information_schema.columns
      where table_schema = 'public'
        and table_name = $1
        and is_generated = 'NEVER'
      order by ordinal_position
    `,
    [table.name],
  );

  if (result.rows.length === 0) {
    throw archiveError("domestic_archive_table_missing", table.name);
  }

  const columns = result.rows.map((row) => ({
    columnName: row.column_name,
    dataType: row.data_type,
    isIdentity: row.is_identity === "YES",
    ordinalPosition: Number(row.ordinal_position),
    udtName: row.udt_name,
  }));
  const columnNames = new Set(columns.map(({ columnName }) => columnName));

  for (const keyColumn of table.keyColumns) {
    if (!columnNames.has(keyColumn)) {
      throw archiveError(
        "domestic_archive_key_column_missing",
        `${table.name}:${keyColumn}`,
      );
    }
  }

  return {
    columns,
    keyColumns: [...table.keyColumns],
    name: table.name,
  };
}

export function buildPageQuery(tableShape, cursor, pageSize = 500) {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 10_000) {
    throw archiveError("domestic_archive_page_size_invalid");
  }

  const tableName = quoteIdentifier(tableShape.name);
  const columns = tableShape.columns.map(({ columnName }) =>
    quoteIdentifier(columnName),
  );
  const keys = tableShape.keyColumns.map(quoteIdentifier);
  const rowExpression = `jsonb_build_array(${columns
    .map((column) => `${column}::text`)
    .join(", ")})::text`;
  const keyExpression = `jsonb_build_array(${keys
    .map((column) => `${column}::text`)
    .join(", ")})::text`;
  const cursorColumns = keys
    .map((column, index) => `${column}::text as cursor_${index}`)
    .join(", ");
  const values = cursor ? [...cursor] : [];

  if (cursor && cursor.length !== keys.length) {
    throw archiveError("domestic_archive_cursor_shape_invalid", tableShape.name);
  }

  const where = cursor
    ? `where (${keys.map((key) => `${key}::text`).join(", ")}) > (${keys
        .map((_, index) => `$${index + 1}::text`)
        .join(", ")})`
    : "";
  const limitParameter = values.length + 1;
  values.push(pageSize);

  return {
    text: `
      select
        ${rowExpression} as row_json,
        ${keyExpression} as key_json,
        ${cursorColumns}
      from public.${tableName}
      ${where}
      order by ${keys.map((key) => `${key}::text`).join(", ")}
      limit $${limitParameter}::integer
    `,
    values,
  };
}

/**
 * @param {import("pg").PoolClient | { query: Function }} client
 * @param {{ name: string, keyColumns: ReadonlyArray<string>, columns: ReadonlyArray<{ columnName: string }> }} tableShape
 * @param {(rowJson: string) => Promise<unknown>} [onRow]
 * @param {number} [pageSize]
 */
export async function scanTable(
  client,
  tableShape,
  onRow = async () => undefined,
  pageSize = 500,
) {
  const keyHash = createHash("sha256");
  const stableHash = createHash("sha256");
  let cursor;
  let rowCount = 0;

  while (true) {
    const result = await client.query(buildPageQuery(tableShape, cursor, pageSize));

    for (const row of result.rows) {
      if (typeof row.key_json !== "string" || typeof row.row_json !== "string") {
        throw archiveError("domestic_archive_canonical_row_invalid", tableShape.name);
      }

      const nextCursor = JSON.parse(row.key_json);
      if (
        !Array.isArray(nextCursor) ||
        nextCursor.length !== tableShape.keyColumns.length ||
        nextCursor.some((value) => typeof value !== "string")
      ) {
        throw archiveError("domestic_archive_key_value_invalid", tableShape.name);
      }

      keyHash.update(`${row.key_json}\n`);
      stableHash.update(`${row.row_json}\n`);
      await onRow(row.row_json);
      cursor = nextCursor;
      rowCount += 1;
    }

    if (result.rows.length < pageSize) {
      break;
    }
  }

  return {
    primaryKeySha256: keyHash.digest("hex"),
    rowCount,
    stableFieldsSha256: stableHash.digest("hex"),
  };
}

function validateDigest(value, code, tableName) {
  if (!sha256Pattern.test(value)) {
    throw archiveError(code, tableName);
  }
}

function validateManifest(manifest) {
  if (!manifest || manifest.archiveVersion !== archiveVersion) {
    throw archiveError("domestic_archive_version_invalid");
  }

  if (
    !Array.isArray(manifest.excludedTables) ||
    manifest.excludedTables.length !== EXCLUDED_TABLES.length ||
    manifest.excludedTables.some(
      (name, index) => name !== EXCLUDED_TABLES[index],
    )
  ) {
    throw archiveError("domestic_archive_excluded_tables_invalid");
  }

  if (
    !Array.isArray(manifest.tables) ||
    manifest.tables.length !== TRANSFER_TABLES.length
  ) {
    throw archiveError("domestic_archive_table_catalog_invalid");
  }

  for (const [index, catalogTable] of TRANSFER_TABLES.entries()) {
    const table = manifest.tables[index];
    if (!table || table.name !== catalogTable.name) {
      throw archiveError("domestic_archive_table_catalog_invalid");
    }
    if (
      !Array.isArray(table.keyColumns) ||
      table.keyColumns.length !== catalogTable.keyColumns.length ||
      table.keyColumns.some(
        (column, keyIndex) => column !== catalogTable.keyColumns[keyIndex],
      )
    ) {
      throw archiveError("domestic_archive_key_columns_invalid", table.name);
    }
    if (table.file !== `${table.name}.jsonl` || path.basename(table.file) !== table.file) {
      throw archiveError("domestic_archive_file_name_invalid", table.name);
    }
    if (!Number.isSafeInteger(table.rowCount) || table.rowCount < 0) {
      throw archiveError("domestic_archive_row_count_invalid", table.name);
    }
    if (!Array.isArray(table.columns) || table.columns.length === 0) {
      throw archiveError("domestic_archive_columns_invalid", table.name);
    }

    for (const [columnIndex, column] of table.columns.entries()) {
      if (
        !column ||
        !identifierPattern.test(column.columnName) ||
        typeof column.dataType !== "string" ||
        typeof column.udtName !== "string" ||
        typeof column.isIdentity !== "boolean" ||
        column.ordinalPosition !== columnIndex + 1
      ) {
        throw archiveError("domestic_archive_columns_invalid", table.name);
      }
    }

    validateDigest(table.fileSha256, "domestic_archive_file_digest_invalid", table.name);
    validateDigest(
      table.primaryKeySha256,
      "domestic_archive_key_digest_invalid",
      table.name,
    );
    validateDigest(
      table.stableFieldsSha256,
      "domestic_archive_stable_digest_invalid",
      table.name,
    );
  }

  return manifest;
}

export async function readArchiveMetadata(directory) {
  let manifest;
  try {
    manifest = JSON.parse(
      await readFile(path.join(directory, "manifest.json"), "utf8"),
    );
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw archiveError("domestic_archive_manifest_json_invalid");
    }
    throw error;
  }

  return validateManifest(manifest);
}

async function sha256File(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

export async function verifyArchiveFiles(directory, manifest) {
  validateManifest(manifest);

  for (const table of manifest.tables) {
    const digest = await sha256File(path.join(directory, table.file));
    if (digest !== table.fileSha256) {
      throw archiveError("domestic_archive_file_checksum_mismatch", table.name);
    }
  }
}
