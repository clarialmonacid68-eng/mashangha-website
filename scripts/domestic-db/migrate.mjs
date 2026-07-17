import path from "node:path";
import { fileURLToPath } from "node:url";

import { Pool } from "pg";

import {
  applyMigrations,
  assertDomesticTarget,
  discoverMigrations,
  readMigrationStatus,
} from "./lib/migrations.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(__dirname, "../..");
const migrationDirectory = path.join(rootDirectory, "database/domestic/migrations");
const command = process.argv[2];
const confirmed = process.argv.slice(3).includes("--confirm-domestic-target");
const databaseUrl = process.env.DOMESTIC_DATABASE_URL;
const expectedDatabase = process.env.DOMESTIC_EXPECTED_DATABASE;

function commandError(message) {
  console.error(message);
  process.exitCode = 1;
}

async function currentDatabase(pool) {
  const client = await pool.connect();

  try {
    const { rows } = await client.query("select current_database() as database;");
    return rows[0]?.database;
  } finally {
    client.release();
  }
}

async function run() {
  if (command !== "status" && command !== "up") {
    throw new Error("domestic_migration_command_invalid");
  }

  if (!databaseUrl) {
    throw new Error("domestic_target_database_url_required");
  }

  assertDomesticTarget(
    { confirmed, databaseUrl, expectedDatabase },
    expectedDatabase,
  );

  const migrations = discoverMigrations(migrationDirectory);
  const pool = new Pool({ connectionString: databaseUrl });
  let handedToRunner = false;

  try {
    assertDomesticTarget(
      { confirmed, databaseUrl, expectedDatabase },
      await currentDatabase(pool),
    );

    if (command === "status") {
      handedToRunner = true;
      const status = await readMigrationStatus(pool, migrations);

      for (const migration of status) {
        console.log(`${migration.version} ${migration.status} ${migration.filename}`);
      }

      return;
    }

    handedToRunner = true;
    const result = await applyMigrations(pool, migrations);
    console.log(`domestic_migrations_applied:${result.applied.join(",") || "none"}`);
  } finally {
    if (!handedToRunner) {
      await pool.end();
    }
  }
}

run().catch((error) => {
  commandError(error instanceof Error ? error.message : "domestic_migration_failed");
});
