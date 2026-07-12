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
const migrationScript = path.resolve(
  process.cwd(),
  "scripts/domestic-db/migrate.mjs",
);

function migration(version: string, sql: string) {
  return {
    checksumSha256: `checksum-${version}`,
    filename: `${version}_migration.sql`,
    sql,
    version,
  };
}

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

  it.each([
    {
      expectedError: "domestic_target_expected_database_required",
      expectedName: "",
      url: "postgres://mshcode_migrator:local_only@127.0.0.1:1/mshcode_domestic_test",
    },
    {
      expectedError: "domestic_target_database_mismatch",
      expectedName: "mshcode_domestic_test",
      url: "postgres://mshcode_migrator:local_only@127.0.0.1:1/wrong_database",
    },
  ])("rejects $expectedError before opening a database connection", async ({
    expectedError,
    expectedName,
    url,
  }) => {
    await expect(
      execFileAsync(process.execPath, [
        migrationScript,
        "status",
        "--confirm-domestic-target",
      ], {
        env: {
          ...process.env,
          DOMESTIC_DATABASE_URL: url,
          DOMESTIC_EXPECTED_DATABASE: expectedName,
        },
      }),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining(expectedError),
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

  it("uses separate guarded transactions for pending migrations", async () => {
    const ledger: Array<{
      checksum_sha256: string;
      filename: string;
      version: string;
    }> = [];
    const query = vi.fn(async (statement: string, parameters?: string[]) => {
      if (
        statement.trimStart().startsWith("select") &&
        statement.includes("from public.domestic_schema_migrations")
      ) {
        return { rows: ledger.map((row) => ({ ...row })) };
      }
      if (statement.includes("insert into public.domestic_schema_migrations")) {
        ledger.push({
          checksum_sha256: parameters?.[2] ?? "",
          filename: parameters?.[1] ?? "",
          version: parameters?.[0] ?? "",
        });
      }

      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = {
      connect: vi.fn(async () => client),
      end: vi.fn(async () => undefined),
    };

    const result = await applyMigrations(pool, [
      migration("0001", "select first_migration;"),
      migration("0002", "select second_migration;"),
    ]);

    const statements = query.mock.calls.map(([statement]) => statement);
    const indexOfStatement = (fragment: string, start = 0) =>
      statements.findIndex(
        (statement, index) => index >= start && statement.includes(fragment),
      );
    expect(statements).toContain("set role mshcode_migrator;");
    expect(statements).toContain(
      "select pg_advisory_lock(hashtextextended('mshcode_domestic_migrations', 0));",
    );
    expect(
      statements.some((statement) =>
        statement.includes("create trigger domestic_schema_migrations_append_only"),
      ),
    ).toBe(true);
    const beginOne = indexOfStatement("begin");
    const firstMigration = indexOfStatement("select first_migration;", beginOne);
    const firstRevalidation = indexOfStatement(
      "from public.domestic_schema_migrations",
      firstMigration,
    );
    const firstInsert = indexOfStatement(
      "insert into public.domestic_schema_migrations",
      firstRevalidation,
    );
    const firstCommit = indexOfStatement("commit", firstInsert);
    const beginTwo = indexOfStatement("begin", firstCommit + 1);
    const secondMigration = indexOfStatement("select second_migration;", beginTwo);
    const secondInsert = indexOfStatement(
      "insert into public.domestic_schema_migrations",
      secondMigration,
    );
    const secondCommit = indexOfStatement("commit", secondInsert);

    expect(beginOne).toBeGreaterThan(-1);
    expect(firstMigration).toBeGreaterThan(beginOne);
    expect(firstRevalidation).toBeGreaterThan(firstMigration);
    expect(firstInsert).toBeGreaterThan(firstRevalidation);
    expect(firstCommit).toBeGreaterThan(firstInsert);
    expect(beginTwo).toBeGreaterThan(firstCommit);
    expect(secondMigration).toBeGreaterThan(beginTwo);
    expect(secondInsert).toBeGreaterThan(secondMigration);
    expect(secondCommit).toBeGreaterThan(secondInsert);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("insert into public.domestic_schema_migrations"),
      ["0001", "0001_migration.sql", "checksum-0001"],
    );
    expect(result).toEqual({ applied: ["0001", "0002"], pending: [] });
    expect(client.release).toHaveBeenCalledOnce();
    expect(pool.end).toHaveBeenCalledOnce();
  });

  it("rejects a non-empty public schema before the baseline migration", async () => {
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("pg_catalog.pg_class")) {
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
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("pg_catalog.pg_class"),
    );
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining("information_schema.tables"),
    );
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining("create table if not exists public.domestic_schema_migrations"),
    );
    expect(client.release).toHaveBeenCalledOnce();
    expect(pool.end).toHaveBeenCalledOnce();
  });

  it("rejects an attempted historical ledger UPDATE at the runner boundary", async () => {
    const applied = {
      checksum_sha256: "checksum-0001",
      filename: "0001_migration.sql",
      version: "0001",
    };
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("to_regclass")) {
        return { rows: [{ migration_table: "domestic_schema_migrations" }] };
      }
      if (
        statement.trimStart().startsWith("select") &&
        statement.includes("from public.domestic_schema_migrations")
      ) {
        return { rows: [applied] };
      }
      if (statement === "update public.domestic_schema_migrations set filename = 'changed';") {
        throw new Error("domestic_migration_ledger_append_only");
      }

      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = { connect: vi.fn(async () => client), end: vi.fn() };

    await expect(
      applyMigrations(pool, [
        migration("0001", "select original;"),
        migration(
          "0002",
          "update public.domestic_schema_migrations set filename = 'changed';",
        ),
      ]),
    ).rejects.toThrow("domestic_migration_ledger_append_only");
    expect(query).toHaveBeenCalledWith("rollback");
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining("insert into public.domestic_schema_migrations"),
      ["0002", "0002_migration.sql", "checksum-0002"],
    );
  });

  it("rejects an attempted historical ledger DELETE at the runner boundary", async () => {
    const applied = {
      checksum_sha256: "checksum-0001",
      filename: "0001_migration.sql",
      version: "0001",
    };
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("to_regclass")) {
        return { rows: [{ migration_table: "domestic_schema_migrations" }] };
      }
      if (
        statement.trimStart().startsWith("select") &&
        statement.includes("from public.domestic_schema_migrations")
      ) {
        return { rows: [applied] };
      }
      if (statement === "delete from public.domestic_schema_migrations;") {
        throw new Error("domestic_migration_ledger_append_only");
      }

      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = { connect: vi.fn(async () => client), end: vi.fn() };

    await expect(
      applyMigrations(pool, [
        migration("0001", "select original;"),
        migration("0002", "delete from public.domestic_schema_migrations;"),
      ]),
    ).rejects.toThrow("domestic_migration_ledger_append_only");
    expect(query).toHaveBeenCalledWith("rollback");
  });

  it("detects historical ledger mutation after a migration disables its trigger", async () => {
    const original = {
      checksum_sha256: "checksum-0001",
      filename: "0001_migration.sql",
      version: "0001",
    };
    const mutated = { ...original, checksum_sha256: "changed" };
    let ledgerReads = 0;
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("to_regclass")) {
        return { rows: [{ migration_table: "domestic_schema_migrations" }] };
      }
      if (
        statement.trimStart().startsWith("select") &&
        statement.includes("from public.domestic_schema_migrations")
      ) {
        ledgerReads += 1;
        return { rows: ledgerReads === 1 ? [original] : [mutated] };
      }

      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = { connect: vi.fn(async () => client), end: vi.fn() };

    await expect(
      applyMigrations(pool, [
        migration("0001", "select original;"),
        migration(
          "0002",
          "drop trigger domestic_schema_migrations_append_only on public.domestic_schema_migrations;",
        ),
      ]),
    ).rejects.toThrow("domestic_migration_ledger_mutation:0001");
    expect(query).toHaveBeenCalledWith("rollback");
  });

  it("restores the append-only ledger guard after migration SQL", async () => {
    const ledger: Array<{
      checksum_sha256: string;
      filename: string;
      version: string;
    }> = [];
    const query = vi.fn(async (statement: string, parameters?: string[]) => {
      if (statement.includes("to_regclass")) {
        return { rows: [] };
      }
      if (
        statement.trimStart().startsWith("select") &&
        statement.includes("from public.domestic_schema_migrations")
      ) {
        return { rows: ledger.map((row) => ({ ...row })) };
      }
      if (statement.includes("insert into public.domestic_schema_migrations")) {
        ledger.push({
          checksum_sha256: parameters?.[2] ?? "",
          filename: parameters?.[1] ?? "",
          version: parameters?.[0] ?? "",
        });
      }

      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = { connect: vi.fn(async () => client), end: vi.fn() };
    const removingMigration = migration(
      "0001",
      "drop trigger domestic_schema_migrations_append_only on public.domestic_schema_migrations;",
    );

    await applyMigrations(pool, [removingMigration]);

    const statements = query.mock.calls.map(([statement]) => statement);
    const guardStatements = statements.filter((statement) =>
      statement.includes("create trigger domestic_schema_migrations_append_only"),
    );
    const removalIndex = statements.indexOf(removingMigration.sql);
    const restoredGuardIndex = statements.findIndex(
      (statement, index) =>
        index > removalIndex &&
        statement.includes("create trigger domestic_schema_migrations_append_only"),
    );
    const insertIndex = statements.findIndex((statement) =>
      statement.includes("insert into public.domestic_schema_migrations"),
    );

    expect(guardStatements).toHaveLength(2);
    expect(restoredGuardIndex).toBeGreaterThan(removalIndex);
    expect(insertIndex).toBeGreaterThan(restoredGuardIndex);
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

  it("rolls back a failed BEGIN without masking it when rollback also fails", async () => {
    const query = vi.fn(async (statement: string) => {
      if (statement === "begin") {
        throw new Error("begin failed");
      }
      if (statement === "rollback") {
        throw new Error("rollback failed");
      }

      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = {
      connect: vi.fn(async () => client),
      end: vi.fn(async () => undefined),
    };

    await expect(
      applyMigrations(pool, [migration("0001", "select migration;")]),
    ).rejects.toThrow("begin failed");
    expect(query).toHaveBeenCalledWith("rollback");
    expect(query).toHaveBeenCalledWith(
      "select pg_advisory_unlock(hashtextextended('mshcode_domestic_migrations', 0));",
    );
    expect(client.release).toHaveBeenCalledOnce();
    expect(pool.end).toHaveBeenCalledOnce();
  });

  it("preserves a migration error when unlock and client cleanup fail", async () => {
    const query = vi.fn(async (statement: string) => {
      if (statement === "select broken;") {
        throw new Error("migration failed");
      }
      if (statement.includes("pg_advisory_unlock")) {
        throw new Error("unlock failed");
      }

      return { rows: [] };
    });
    const client = {
      query,
      release: vi.fn(() => {
        throw new Error("release failed");
      }),
    };
    const pool = {
      connect: vi.fn(async () => client),
      end: vi.fn(async () => undefined),
    };

    await expect(
      applyMigrations(pool, [migration("0001", "select broken;")]),
    ).rejects.toThrow("migration failed");
    expect(query).toHaveBeenCalledWith("rollback");
    expect(client.release).toHaveBeenCalledOnce();
    expect(pool.end).toHaveBeenCalledOnce();
  });

  it.each([
    {
      configure: (query: ReturnType<typeof vi.fn>, pool: { connect: ReturnType<typeof vi.fn> }) => {
        pool.connect.mockRejectedValueOnce(new Error("connect failed"));
      },
      expectedUnlock: false,
      expectedRelease: 0,
      name: "connect",
    },
    {
      configure: (query: ReturnType<typeof vi.fn>) => {
        query.mockImplementation(async (statement: string) => {
          if (statement === "set role mshcode_migrator;") {
            throw new Error("role failed");
          }
          return { rows: [] };
        });
      },
      expectedUnlock: false,
      expectedRelease: 1,
      name: "SET ROLE",
    },
    {
      configure: (query: ReturnType<typeof vi.fn>) => {
        query.mockImplementation(async (statement: string) => {
          if (statement.includes("pg_advisory_lock")) {
            throw new Error("lock failed");
          }
          return { rows: [] };
        });
      },
      expectedUnlock: false,
      expectedRelease: 1,
      name: "advisory lock",
    },
  ])("releases the client and pool after a $name failure", async ({
    configure,
    expectedRelease,
    expectedUnlock,
  }) => {
    const query = vi.fn(async (statement: string) => {
      void statement;
      return { rows: [] };
    });
    const client = { query, release: vi.fn() };
    const pool = {
      connect: vi.fn(async () => client),
      end: vi.fn(async () => undefined),
    };
    configure(query, pool);

    await expect(applyMigrations(pool, [])).rejects.toThrow();
    expect(client.release).toHaveBeenCalledTimes(expectedRelease);
    expect(pool.end).toHaveBeenCalledOnce();
    expect(
      query.mock.calls.some(
        ([statement]) =>
          statement ===
          "select pg_advisory_unlock(hashtextextended('mshcode_domestic_migrations', 0));",
      ),
    ).toBe(expectedUnlock);
  });
});
