import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  applyMigrations,
  assertDomesticTarget,
  discoverMigrations,
  validateAppliedChecksum,
} from "../../../scripts/domestic-db/lib/migrations.mjs";

const temporaryDirectories: string[] = [];
const execFileAsync = promisify(execFile);

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

describe("domestic migration runner", () => {
  it("requires explicit confirmation before targeting a domestic database", () => {
    expect(() =>
      assertDomesticTarget({ confirmed: false }, "mshcode_domestic_test"),
    ).toThrow("domestic_target_confirmation_required");
  });

  it("rejects an unexpected database name", () => {
    expect(() =>
      assertDomesticTarget(
        { expectedDatabase: "wrong" },
        "mshcode_domestic_test",
      ),
    ).toThrow("domestic_target_database_mismatch");
  });

  it("rejects a database URL that targets a different database", () => {
    expect(() =>
      assertDomesticTarget(
        {
          confirmed: true,
          databaseUrl: "postgres://mshcode_migrator:local_only@127.0.0.1/wrong",
          expectedDatabase: "mshcode_domestic_test",
        },
        "mshcode_domestic_test",
      ),
    ).toThrow("domestic_target_database_mismatch");
  });

  it("rejects a missing confirmation before opening a database connection", async () => {
    const migrationScript = path.resolve(
      process.cwd(),
      "scripts/domestic-db/migrate.mjs",
    );

    await expect(
      execFileAsync(process.execPath, [migrationScript, "status"], {
        env: {
          ...process.env,
          DOMESTIC_DATABASE_URL:
            "postgres://mshcode_migrator:local_only@127.0.0.1:1/mshcode_domestic_test",
          DOMESTIC_EXPECTED_DATABASE: "mshcode_domestic_test",
        },
      }),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("domestic_target_confirmation_required"),
    });
  });

  it("discovers sorted, versioned SQL migrations", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "domestic-migrations-"));
    temporaryDirectories.push(directory);
    await writeFile(path.join(directory, "0002_add_profiles.sql"), "select 2;\n");
    await writeFile(path.join(directory, "0001_create_users.sql"), "select 1;\n");

    expect(discoverMigrations(directory).map((item) => item.version)).toEqual([
      "0001",
      "0002",
    ]);
  });

  it("rejects a changed checksum for an applied migration", () => {
    const applied = {
      checksum_sha256: "original-checksum",
      filename: "0001_create_users.sql",
      version: "0001",
    };
    const changed = {
      checksumSha256: "changed-checksum",
      filename: "0001_create_users.sql",
      sql: "select 2;\n",
      version: "0001",
    };

    expect(() => validateAppliedChecksum(applied, changed)).toThrow(
      "domestic_migration_checksum_mismatch:0001",
    );
  });

  it("applies pending migrations inside individual transactions", async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    const client = { query, release: vi.fn() };
    const pool = {
      connect: vi.fn(async () => client),
      end: vi.fn(async () => undefined),
    };

    const result = await applyMigrations(pool, [
      {
        checksumSha256: "checksum-0001",
        filename: "0001_create_users.sql",
        sql: "create table public.users (id uuid primary key);",
        version: "0001",
      },
    ]);

    const statements = query.mock.calls.map(([statement]) => statement);
    expect(statements).toContain("set role mshcode_migrator;");
    expect(statements).toContain(
      "select pg_advisory_lock(hashtextextended('mshcode_domestic_migrations', 0));",
    );
    expect(statements).toContain("begin");
    expect(statements).toContain(
      "create table public.users (id uuid primary key);",
    );
    expect(statements).toContain("commit");
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("insert into public.domestic_schema_migrations"),
      ["0001", "0001_create_users.sql", "checksum-0001"],
    );
    expect(result).toEqual({ applied: ["0001"], pending: [] });
    expect(client.release).toHaveBeenCalledOnce();
    expect(pool.end).toHaveBeenCalledOnce();
  });

  it("rejects a non-empty public schema before the baseline migration", async () => {
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("information_schema.tables")) {
        return { rows: [{ tablename: "users" }] };
      }

      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = {
      connect: vi.fn(async () => client),
      end: vi.fn(async () => undefined),
    };

    await expect(applyMigrations(pool, [])).rejects.toThrow(
      "domestic_migration_baseline_not_empty",
    );
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining("create table if not exists public.domestic_schema_migrations"),
    );
    expect(client.release).toHaveBeenCalledOnce();
    expect(pool.end).toHaveBeenCalledOnce();
  });

  it("rolls back a failed migration and releases the advisory lock", async () => {
    const query = vi.fn(async (statement: string) => {
      if (statement === "select broken;") {
        throw new Error("migration failed");
      }

      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = {
      connect: vi.fn(async () => client),
      end: vi.fn(async () => undefined),
    };

    await expect(
      applyMigrations(pool, [
        {
          checksumSha256: "checksum-0001",
          filename: "0001_create_users.sql",
          sql: "select broken;",
          version: "0001",
        },
      ]),
    ).rejects.toThrow("migration failed");

    const statements = query.mock.calls.map(([statement]) => statement);
    expect(statements).toContain("rollback");
    expect(statements).toContain(
      "select pg_advisory_unlock(hashtextextended('mshcode_domestic_migrations', 0));",
    );
    expect(client.release).toHaveBeenCalledOnce();
    expect(pool.end).toHaveBeenCalledOnce();
  });
});
