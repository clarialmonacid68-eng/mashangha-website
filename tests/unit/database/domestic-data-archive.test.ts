import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildPageQuery,
  quoteIdentifier,
  readArchiveMetadata,
  readTableShape,
  scanTable,
  verifyArchiveFiles,
} from "../../../scripts/domestic-db/lib/data-archive.mjs";
import {
  EXCLUDED_TABLES,
  TRANSFER_TABLES,
} from "../../../scripts/domestic-db/lib/data-catalog.mjs";
import {
  assertReadOnlySource,
  exportDomesticArchive,
  parseExportArguments,
} from "../../../scripts/domestic-db/export-data.mjs";
import {
  assertDomesticImportTarget,
  assertRequiredMigrations,
  assertTargetTablesEmpty,
  buildInsertQuery,
  parseArchiveRow,
  parseImportArguments,
  validateImportTableShape,
} from "../../../scripts/domestic-db/import-data.mjs";
import {
  assertDomesticVerificationTarget,
  assertTableDigest,
  buildForeignKeyOrphanQuery,
  parseVerifyArguments,
} from "../../../scripts/domestic-db/verify-data.mjs";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe("domestic data catalog", () => {
  it("uses the exact foreign-key-safe transfer order and excludes ephemeral Auth state", () => {
    expect(
      TRANSFER_TABLES.map(
        ({ name, keyColumns }) => `${name}:${keyColumns.join(",")}`,
      ),
    ).toEqual([
      "auth_identities:id",
      "profiles:id",
      "user_roles:user_id,role",
      "developer_profiles:user_id",
      "demands:id",
      "demand_attachments:id",
      "quotes:id",
      "orders:id",
      "order_messages:id",
      "order_attachments:id",
      "deliveries:id",
      "order_status_history:id",
      "supplement_orders:id",
      "payments:id",
      "refunds:id",
      "profit_shares:id",
      "reviews:id",
      "disputes:id",
      "dispute_evidence:id",
      "audit_logs:id",
      "notifications:id",
      "products:id",
      "product_secrets:product_id",
      "product_purchases:id",
    ]);
    expect(EXCLUDED_TABLES).toEqual(["auth_email_tokens", "auth_sessions"]);
  });

  it("quotes only catalog-safe PostgreSQL identifiers", () => {
    expect(quoteIdentifier("order_messages")).toBe('"order_messages"');
    expect(() => quoteIdentifier("public.users; drop table users")).toThrow(
      "domestic_archive_identifier_invalid",
    );
  });
});

describe("domestic archive table scanning", () => {
  const table = TRANSFER_TABLES.find(({ name }) => name === "auth_identities")!;

  it("introspects non-generated columns and requires every key column", async () => {
    const client = {
      query: vi.fn(async () => ({
        rows: [
          {
            column_name: "id",
            data_type: "uuid",
            is_generated: "NEVER",
            is_identity: "NO",
            ordinal_position: 1,
            udt_name: "uuid",
          },
          {
            column_name: "email",
            data_type: "text",
            is_generated: "NEVER",
            is_identity: "NO",
            ordinal_position: 2,
            udt_name: "text",
          },
        ],
      })),
    };

    await expect(readTableShape(client, table)).resolves.toMatchObject({
      columns: [
        { columnName: "id", dataType: "uuid", isIdentity: false, udtName: "uuid" },
        { columnName: "email", dataType: "text", isIdentity: false, udtName: "text" },
      ],
      keyColumns: ["id"],
      name: "auth_identities",
    });

    client.query.mockResolvedValueOnce({
      rows: [
        {
          column_name: "email",
          data_type: "text",
          is_generated: "NEVER",
          is_identity: "NO",
          ordinal_position: 1,
          udt_name: "text",
        },
      ],
    });
    await expect(readTableShape(client, table)).rejects.toThrow(
      "domestic_archive_key_column_missing:auth_identities:id",
    );
  });

  it("builds parameterized keyset pagination without embedding cursor data", () => {
    const query = buildPageQuery(
      {
        columns: [
          { columnName: "user_id" },
          { columnName: "role" },
          { columnName: "created_at" },
        ],
        keyColumns: ["user_id", "role"],
        name: "user_roles",
      },
      ["user'; drop table profiles; --", "customer"],
      500,
    );

    expect(query.text).toContain(
      '("user_id"::text, "role"::text) > ($1::text, $2::text)',
    );
    expect(query.text).toContain("limit $3::integer");
    expect(query.text).not.toContain("drop table");
    expect(query.values).toEqual([
      "user'; drop table profiles; --",
      "customer",
      500,
    ]);
  });

  it("hashes canonical key and full-row JSON incrementally across pages", async () => {
    const firstRows = [
      { key_json: '["1"]', row_json: '["1","9007199254740993"]' },
      { key_json: '["2"]', row_json: '["2","2026-07-12 10:00:00+00"]' },
    ];
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce({ rows: firstRows })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const rows: string[] = [];

    const result = await scanTable(
      client,
      {
        columns: [{ columnName: "id" }, { columnName: "value" }],
        keyColumns: ["id"],
        name: "audit_logs",
      },
      async (row) => rows.push(row),
      2,
    );
    const digest = (values: string[]) =>
      createHash("sha256")
        .update(values.map((value) => `${value}\n`).join(""))
        .digest("hex");

    expect(rows).toEqual(firstRows.map(({ row_json }) => row_json));
    expect(result).toEqual({
      primaryKeySha256: digest(firstRows.map(({ key_json }) => key_json)),
      rowCount: 2,
      stableFieldsSha256: digest(firstRows.map(({ row_json }) => row_json)),
    });
    expect(client.query).toHaveBeenCalledTimes(2);
  });
});

describe("domestic archive manifest", () => {
  it("accepts only the exact catalog and verifies every data file checksum", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "domestic-archive-"));
    temporaryDirectories.push(directory);
    const tables = [];

    for (const table of TRANSFER_TABLES) {
      const file = `${table.name}.jsonl`;
      const content = "";
      await writeFile(path.join(directory, file), content, { mode: 0o600 });
      tables.push({
        columns: table.keyColumns.map((columnName, index) => ({
          columnName,
          dataType: "text",
          isIdentity: false,
          ordinalPosition: index + 1,
          udtName: "text",
        })),
        file,
        fileSha256: createHash("sha256").update(content).digest("hex"),
        keyColumns: table.keyColumns,
        name: table.name,
        primaryKeySha256: createHash("sha256").digest("hex"),
        rowCount: 0,
        stableFieldsSha256: createHash("sha256").digest("hex"),
      });
    }
    await writeFile(
      path.join(directory, "manifest.json"),
      JSON.stringify({
        archiveVersion: 1,
        excludedTables: EXCLUDED_TABLES,
        tables,
      }),
      { mode: 0o600 },
    );

    const manifest = await readArchiveMetadata(directory);
    await expect(verifyArchiveFiles(directory, manifest)).resolves.toBeUndefined();

    await mkdir(path.join(directory, "nested"));
    const unsafe = structuredClone(manifest);
    unsafe.tables[0].file = "../auth_identities.jsonl";
    await writeFile(
      path.join(directory, "manifest.json"),
      JSON.stringify(unsafe),
      { mode: 0o600 },
    );
    await expect(readArchiveMetadata(directory)).rejects.toThrow(
      "domestic_archive_file_name_invalid:auth_identities",
    );
  });
});

describe("domestic read-only archive export", () => {
  it("requires confirmation and matching URL/actual database names", () => {
    expect(() =>
      assertReadOnlySource(
        {
          confirmed: false,
          databaseUrl: "postgres://localhost/mshcode_source",
          expectedDatabase: "mshcode_source",
        },
        "mshcode_source",
      ),
    ).toThrow("domestic_source_confirmation_required");
    expect(() =>
      assertReadOnlySource(
        {
          confirmed: true,
          databaseUrl: "postgres://localhost/wrong",
          expectedDatabase: "mshcode_source",
        },
        "mshcode_source",
      ),
    ).toThrow("domestic_source_database_mismatch");
    expect(() =>
      assertReadOnlySource(
        {
          confirmed: true,
          databaseUrl: "postgres://localhost/mshcode_source",
          expectedDatabase: "mshcode_source",
        },
        "other_database",
      ),
    ).toThrow("domestic_source_database_mismatch");
  });

  it("parses exactly one output directory and rejects incomplete CLI arguments", () => {
    expect(
      parseExportArguments([
        "--confirm-read-only-source",
        "--output",
        ".domestic-db/archive-1",
      ]),
    ).toEqual({
      confirmed: true,
      outputDirectory: ".domestic-db/archive-1",
    });
    expect(() => parseExportArguments(["--output"])).toThrow(
      "domestic_source_output_required",
    );
    expect(() => parseExportArguments(["--unknown"])).toThrow(
      "domestic_source_argument_invalid:--unknown",
    );
  });

  it("rejects an existing output before creating a database pool", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "domestic-export-existing-"));
    temporaryDirectories.push(directory);
    const poolFactory = vi.fn();

    await expect(
      exportDomesticArchive(
        {
          confirmed: true,
          databaseUrl: "postgres://localhost/mshcode_source",
          expectedDatabase: "mshcode_source",
          outputDirectory: directory,
        },
        { poolFactory },
      ),
    ).rejects.toThrow("domestic_source_output_exists");
    expect(poolFactory).not.toHaveBeenCalled();
  });

  it("exports all catalog tables inside one repeatable-read read-only transaction", async () => {
    const parent = await mkdtemp(path.join(tmpdir(), "domestic-export-"));
    temporaryDirectories.push(parent);
    const outputDirectory = path.join(parent, "archive");
    const query = vi.fn(async (statement: string | { text: string; values: unknown[] }, values?: unknown[]) => {
      const text = typeof statement === "string" ? statement : statement.text;
      const parameters = typeof statement === "string" ? values : statement.values;
      if (text.includes("current_database()")) {
        return { rows: [{ database: "mshcode_source" }] };
      }
      if (text.includes("show transaction_read_only")) {
        return { rows: [{ transaction_read_only: "on" }] };
      }
      if (text.includes("information_schema.columns")) {
        const table = TRANSFER_TABLES.find(({ name }) => name === parameters?.[0])!;
        return {
          rows: table.keyColumns.map((columnName, index) => ({
            column_name: columnName,
            data_type: "text",
            is_generated: "NEVER",
            is_identity: "NO",
            ordinal_position: index + 1,
            udt_name: "text",
          })),
        };
      }
      if (text.includes("jsonb_build_array")) {
        return { rows: [] };
      }
      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = {
      connect: vi.fn(async () => client),
      end: vi.fn(async () => undefined),
    };

    const manifest = await exportDomesticArchive(
      {
        confirmed: true,
        databaseUrl: "postgres://localhost/mshcode_source",
        expectedDatabase: "mshcode_source",
        outputDirectory,
      },
      { poolFactory: () => pool },
    );

    expect(query.mock.calls[0]?.[0]).toBe(
      "begin isolation level repeatable read read only",
    );
    expect(query.mock.calls.some(([statement]) => statement === "commit")).toBe(true);
    expect(manifest.tables).toHaveLength(TRANSFER_TABLES.length);
    expect(manifest.tables.every(({ rowCount }) => rowCount === 0)).toBe(true);
    await expect(readArchiveMetadata(outputDirectory)).resolves.toEqual(manifest);
    await expect(verifyArchiveFiles(outputDirectory, manifest)).resolves.toBeUndefined();
    expect(client.release).toHaveBeenCalledOnce();
    expect(pool.end).toHaveBeenCalledOnce();
  });
});

describe("domestic empty-target archive import", () => {
  it("requires explicit confirmation and exact target database identity", () => {
    expect(() =>
      assertDomesticImportTarget(
        {
          confirmed: false,
          databaseUrl: "postgres://localhost/mshcode_target",
          expectedDatabase: "mshcode_target",
        },
        "mshcode_target",
      ),
    ).toThrow("domestic_import_confirmation_required");
    expect(() =>
      assertDomesticImportTarget(
        {
          confirmed: true,
          databaseUrl: "postgres://localhost/wrong",
          expectedDatabase: "mshcode_target",
        },
        "mshcode_target",
      ),
    ).toThrow("domestic_import_database_mismatch");
  });

  it("parses one archive and rejects unknown or incomplete arguments", () => {
    expect(
      parseImportArguments([
        "--confirm-empty-target",
        "--archive",
        ".domestic-db/archive-1",
      ]),
    ).toEqual({
      archiveDirectory: ".domestic-db/archive-1",
      confirmed: true,
    });
    expect(() => parseImportArguments(["--archive"])).toThrow(
      "domestic_import_archive_required",
    );
    expect(() => parseImportArguments(["--unknown"])).toThrow(
      "domestic_import_argument_invalid:--unknown",
    );
  });

  it("requires applied immutable 0001 and 0002 migrations", () => {
    const expected = [
      { checksumSha256: "a", filename: "0001_schema.sql", version: "0001" },
      { checksumSha256: "b", filename: "0002_permissions.sql", version: "0002" },
    ];
    expect(() => assertRequiredMigrations([], expected)).toThrow(
      "domestic_import_required_migration_missing:0001",
    );
    expect(() =>
      assertRequiredMigrations(
        [
          {
            checksum_sha256: "changed",
            filename: "0001_schema.sql",
            version: "0001",
          },
          {
            checksum_sha256: "b",
            filename: "0002_permissions.sql",
            version: "0002",
          },
        ],
        expected,
      ),
    ).toThrow("domestic_migration_checksum_mismatch:0001");
  });

  it("rejects any non-empty durable or ephemeral target table", () => {
    expect(() =>
      assertTargetTablesEmpty([
        { count: "0", table_name: "profiles" },
        { count: "1", table_name: "auth_sessions" },
      ]),
    ).toThrow("domestic_import_target_not_empty:auth_sessions:1");
  });

  it("requires exact target columns and PostgreSQL types", () => {
    const archiveTable = {
      columns: [
        {
          columnName: "id",
          dataType: "uuid",
          isIdentity: false,
          ordinalPosition: 1,
          udtName: "uuid",
        },
      ],
      name: "profiles",
    };
    expect(() =>
      validateImportTableShape(archiveTable, {
        columns: [{ ...archiveTable.columns[0], udtName: "text" }],
        name: "profiles",
      }),
    ).toThrow("domestic_import_table_shape_mismatch:profiles:id");
  });

  it("parses only string/null JSONL arrays with exact column counts", () => {
    expect(parseArchiveRow('["1",null,"9007199254740993"]', 3, "audit_logs")).toEqual([
      "1",
      null,
      "9007199254740993",
    ]);
    expect(() => parseArchiveRow('[1]', 1, "audit_logs")).toThrow(
      "domestic_import_row_value_invalid:audit_logs",
    );
    expect(() => parseArchiveRow("not-json", 1, "audit_logs")).toThrow(
      "domestic_import_row_json_invalid:audit_logs",
    );
  });

  it("builds parameterized batches and overrides identity values only when needed", () => {
    const identityQuery = buildInsertQuery(
      {
        columns: [
          { columnName: "id", isIdentity: true },
          { columnName: "action", isIdentity: false },
        ],
        name: "audit_logs",
      },
      [["7", "created"], ["8", "updated"]],
    );
    expect(identityQuery.text).toContain("overriding system value");
    expect(identityQuery.text).toContain("values ($1, $2), ($3, $4)");
    expect(identityQuery.values).toEqual(["7", "created", "8", "updated"]);

    const normalQuery = buildInsertQuery(
      {
        columns: [{ columnName: "id", isIdentity: false }],
        name: "profiles",
      },
      [["user-id"]],
    );
    expect(normalQuery.text).not.toContain("overriding system value");
  });
});

describe("domestic target data verification", () => {
  it("requires explicit confirmation and exact target database identity", () => {
    expect(() =>
      assertDomesticVerificationTarget(
        {
          confirmed: false,
          databaseUrl: "postgres://localhost/mshcode_target",
          expectedDatabase: "mshcode_target",
        },
        "mshcode_target",
      ),
    ).toThrow("domestic_verify_confirmation_required");
    expect(() =>
      assertDomesticVerificationTarget(
        {
          confirmed: true,
          databaseUrl: "postgres://localhost/wrong",
          expectedDatabase: "mshcode_target",
        },
        "mshcode_target",
      ),
    ).toThrow("domestic_verify_database_mismatch");
    expect(() =>
      assertDomesticVerificationTarget(
        {
          confirmed: true,
          databaseUrl: "postgres://localhost/mshcode_target",
          expectedDatabase: "mshcode_target",
        },
        "other_database",
      ),
    ).toThrow("domestic_verify_database_mismatch");
  });

  it("parses one archive and rejects unknown or incomplete arguments", () => {
    expect(
      parseVerifyArguments([
        "--confirm-domestic-target",
        "--archive",
        ".domestic-db/archive-1",
      ]),
    ).toEqual({
      archiveDirectory: ".domestic-db/archive-1",
      confirmed: true,
    });
    expect(() => parseVerifyArguments(["--archive"])).toThrow(
      "domestic_verify_archive_required",
    );
    expect(() => parseVerifyArguments(["--unknown"])).toThrow(
      "domestic_verify_argument_invalid:--unknown",
    );
  });

  it("requires row, primary-key, and stable-field digests to match", () => {
    const expected = {
      name: "profiles",
      primaryKeySha256: "a".repeat(64),
      rowCount: 2,
      stableFieldsSha256: "b".repeat(64),
    };
    expect(() => assertTableDigest(expected, { ...expected })).not.toThrow();
    expect(() =>
      assertTableDigest(expected, { ...expected, rowCount: 3 }),
    ).toThrow("domestic_verify_row_count_mismatch:profiles:3:2");
    expect(() =>
      assertTableDigest(expected, {
        ...expected,
        primaryKeySha256: "c".repeat(64),
      }),
    ).toThrow("domestic_verify_primary_key_digest_mismatch:profiles");
    expect(() =>
      assertTableDigest(expected, {
        ...expected,
        stableFieldsSha256: "d".repeat(64),
      }),
    ).toThrow("domestic_verify_stable_fields_digest_mismatch:profiles");
  });

  it("builds a quoted composite foreign-key orphan query", () => {
    const query = buildForeignKeyOrphanQuery({
      childColumns: ["parent_order_id", "tenant_id"],
      childTable: "supplement_orders",
      constraintName: "supplement_orders_parent_fkey",
      parentColumns: ["id", "tenant_id"],
      parentTable: "orders",
    });

    expect(query).toContain('from public."supplement_orders" as child');
    expect(query).toContain('from public."orders" as parent');
    expect(query).toContain('child."parent_order_id" is not null');
    expect(query).toContain('child."tenant_id" is not null');
    expect(query).toContain('parent."id" = child."parent_order_id"');
    expect(query).toContain('parent."tenant_id" = child."tenant_id"');
  });

  it("rejects malformed foreign-key metadata", () => {
    expect(() =>
      buildForeignKeyOrphanQuery({
        childColumns: ["order_id"],
        childTable: "payments",
        constraintName: "payments_order_id_fkey",
        parentColumns: [],
        parentTable: "orders",
      }),
    ).toThrow("domestic_verify_foreign_key_shape_invalid");
  });
});
