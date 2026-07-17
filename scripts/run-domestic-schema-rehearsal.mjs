#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import {
  appendFile,
  cp,
  mkdtemp,
  readFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Pool } from "pg";

import {
  applyMigrations,
  discoverMigrations,
} from "./domestic-db/lib/migrations.mjs";

const image =
  "postgres:17-alpine@sha256:742f40ea20b9ff2ff31db5458d127452988a2164df9e17441e191f3b72252193";
const database = "mshcode_domestic_schema_test";
const postgresPassword = "local_schema_admin_password";
const migratorLogin = "mshcode_migrator_test";
const migratorPassword = "local_schema_migrator_password";
const appLogin = "mshcode_app_test";
const appPassword = "local_schema_app_password";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(__dirname, "..");
const bootstrapPath = path.join(
  rootDirectory,
  "database/domestic/bootstrap-roles.sql",
);
const migrationDirectory = path.join(
  rootDirectory,
  "database/domestic/migrations",
);
const migrationCli = path.join(
  rootDirectory,
  "scripts/domestic-db/migrate.mjs",
);
const integrationTest = "tests/integration/database/domestic-schema.test.ts";
const containerName = `mshcode-domestic-rehearsal-${process.pid}-${Date.now()}`;

let changedMigrationDirectory;

function execute(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: rootDirectory,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 120_000,
    ...options,
  });
}

function docker(args, options = {}) {
  return execute("docker", args, options);
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForPostgres() {
  const deadline = Date.now() + 60_000;

  while (Date.now() < deadline) {
    try {
      docker([
        "exec",
        containerName,
        "pg_isready",
        "-U",
        "postgres",
        "-d",
        database,
      ]);
      return;
    } catch {
      await sleep(500);
    }
  }

  throw new Error("domestic_schema_rehearsal_database_timeout");
}

function mappedPort() {
  const output = docker(["port", containerName, "5432/tcp"]).trim();
  const match = output.match(/127\.0\.0\.1:(\d+)$/m);

  if (!match) {
    throw new Error("domestic_schema_rehearsal_port_missing");
  }

  return match[1];
}

function databaseUrl(user, password, port) {
  const url = new URL(`postgres://127.0.0.1:${port}/${database}`);
  url.username = user;
  url.password = password;
  return url.toString();
}

async function bootstrapRoles() {
  const bootstrapSql = await readFile(bootstrapPath, "utf8");
  const sql = execute("docker", [
    "exec",
    "-i",
    containerName,
    "psql",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "postgres",
    "-d",
    database,
    "-v",
    `migrator_login=${migratorLogin}`,
    "-v",
    `migrator_password=${migratorPassword}`,
    "-v",
    `app_login=${appLogin}`,
    "-v",
    `app_password=${appPassword}`,
    "-f",
    "-",
  ], { input: bootstrapSql });

  if (!sql.includes("COMMIT")) {
    throw new Error("domestic_schema_role_bootstrap_not_committed");
  }
}

function runMigrationCli(command, connectionString) {
  return execute(
    process.execPath,
    [migrationCli, command, "--confirm-domestic-target"],
    {
      env: {
        ...process.env,
        DOMESTIC_DATABASE_URL: connectionString,
        DOMESTIC_EXPECTED_DATABASE: database,
      },
    },
  );
}

function runIntegrationTest(connectionString) {
  return execute(
    "corepack",
    ["pnpm", "exec", "vitest", "run", integrationTest],
    {
      env: {
        ...process.env,
        DOMESTIC_SCHEMA_TEST_DATABASE_URL: connectionString,
      },
    },
  );
}

async function verifyChecksumGuard(connectionString) {
  changedMigrationDirectory = await mkdtemp(
    path.join(tmpdir(), "mshcode-domestic-migrations-"),
  );
  await cp(migrationDirectory, changedMigrationDirectory, { recursive: true });
  await appendFile(
    path.join(changedMigrationDirectory, "0001_domestic_schema.sql"),
    "\n-- deliberate rehearsal checksum mutation\n",
    "utf8",
  );

  const changedMigrations = discoverMigrations(changedMigrationDirectory);
  const pool = new Pool({ connectionString, max: 1, ssl: false });

  try {
    await applyMigrations(pool, changedMigrations);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "domestic_migration_checksum_mismatch:0001"
    ) {
      return;
    }

    throw error;
  }

  throw new Error("domestic_schema_checksum_mutation_was_accepted");
}

try {
  docker([
    "run",
    "-d",
    "--rm",
    "--name",
    containerName,
    "-e",
    `POSTGRES_DB=${database}`,
    "-e",
    `POSTGRES_PASSWORD=${postgresPassword}`,
    "-p",
    "127.0.0.1::5432",
    image,
  ]);
  await waitForPostgres();

  const port = mappedPort();
  const adminUrl = databaseUrl("postgres", postgresPassword, port);
  const migratorUrl = databaseUrl(migratorLogin, migratorPassword, port);

  await bootstrapRoles();
  await bootstrapRoles();

  const firstRun = runMigrationCli("up", migratorUrl);
  if (!firstRun.includes("domestic_migrations_applied:0001,0002")) {
    throw new Error("domestic_schema_first_migration_result_unexpected");
  }

  const secondRun = runMigrationCli("up", migratorUrl);
  if (!secondRun.includes("domestic_migrations_applied:none")) {
    throw new Error("domestic_schema_second_migration_not_noop");
  }

  const status = runMigrationCli("status", migratorUrl);
  for (const version of ["0001", "0002"]) {
    if (!status.includes(`${version} applied`)) {
      throw new Error(`domestic_schema_status_missing:${version}`);
    }
  }

  process.stdout.write(runIntegrationTest(adminUrl));
  await verifyChecksumGuard(migratorUrl);

  console.log("domestic_schema_rehearsal_passed");
  console.log("first_run=0001,0002 second_run=none checksum_mutation=rejected");
} finally {
  if (changedMigrationDirectory) {
    await rm(changedMigrationDirectory, { force: true, recursive: true });
  }

  try {
    docker(["rm", "-f", containerName]);
  } catch {
    // The disposable container may not have started or may already be gone.
  }
}
