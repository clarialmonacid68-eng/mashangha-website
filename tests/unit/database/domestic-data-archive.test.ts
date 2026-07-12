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
