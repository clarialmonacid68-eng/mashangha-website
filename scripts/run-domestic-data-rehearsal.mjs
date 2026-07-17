#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Pool } from "pg";

const image =
  "postgres:17-alpine@sha256:742f40ea20b9ff2ff31db5458d127452988a2164df9e17441e191f3b72252193";
const sourceDatabase = "mshcode_domestic_source_test";
const targetDatabase = "mshcode_domestic_target_test";
const postgresPassword = "local_data_admin_password";
const migratorLogin = "mshcode_data_migrator_test";
const migratorPassword = "local_data_migrator_password";
const appLogin = "mshcode_data_app_test";
const appPassword = "local_data_app_password";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(__dirname, "..");
const bootstrapPath = path.join(
  rootDirectory,
  "database/domestic/bootstrap-roles.sql",
);
const schemaPath = path.join(
  rootDirectory,
  "database/domestic/migrations/0001_domestic_schema.sql",
);
const fixturePath = path.join(
  rootDirectory,
  "scripts/domestic-db/domestic-data-fixture.sql",
);
const migrationCli = path.join(rootDirectory, "scripts/domestic-db/migrate.mjs");
const exportCli = path.join(rootDirectory, "scripts/domestic-db/export-data.mjs");
const importCli = path.join(rootDirectory, "scripts/domestic-db/import-data.mjs");
const verifyCli = path.join(rootDirectory, "scripts/domestic-db/verify-data.mjs");
const integrationTest = "tests/integration/database/domestic-data-transfer.test.ts";
const containerName = `mshcode-domestic-data-${process.pid}-${Date.now()}`;

let archiveParent;

function execute(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: rootDirectory,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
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

async function waitForPostgres(port) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const pool = new Pool({
      connectionString: databaseUrl(
        sourceDatabase,
        "postgres",
        postgresPassword,
        port,
      ),
      max: 1,
      ssl: false,
    });
    try {
      await pool.query("select 1");
      return;
    } catch {
      await sleep(500);
    } finally {
      await pool.end();
    }
  }
  throw new Error("domestic_data_rehearsal_database_timeout");
}

function mappedPort() {
  const output = docker(["port", containerName, "5432/tcp"]).trim();
  const match = output.match(/127\.0\.0\.1:(\d+)$/m);
  if (!match) throw new Error("domestic_data_rehearsal_port_missing");
  return match[1];
}

function databaseUrl(database, user, password, port) {
  const url = new URL(`postgres://127.0.0.1:${port}/${database}`);
  url.username = user;
  url.password = password;
  return url.toString();
}

async function runPsql(database, input) {
  return docker(
    [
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
      "-f",
      "-",
    ],
    { input },
  );
}

async function initializeSource() {
  await runPsql(sourceDatabase, await readFile(schemaPath, "utf8"));
  await runPsql(sourceDatabase, await readFile(fixturePath, "utf8"));
}

async function bootstrapTarget() {
  const sql = await readFile(bootstrapPath, "utf8");
  const output = docker(
    [
      "exec",
      "-i",
      containerName,
      "psql",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "postgres",
      "-d",
      targetDatabase,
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
    ],
    { input: sql },
  );
  if (!output.includes("COMMIT")) {
    throw new Error("domestic_data_role_bootstrap_not_committed");
  }
}

function runNode(script, args, env) {
  return execute(process.execPath, [script, ...args], {
    env: { ...process.env, ...env },
  });
}

function runVerification(targetUrl, archiveDirectory) {
  return runNode(
    verifyCli,
    ["--confirm-domestic-target", "--archive", archiveDirectory],
    {
      DOMESTIC_DATABASE_URL: targetUrl,
      DOMESTIC_EXPECTED_DATABASE: targetDatabase,
    },
  );
}

async function assertMutationRejected(adminTargetUrl, targetUrl, archiveDirectory) {
  const pool = new Pool({ connectionString: adminTargetUrl, max: 1, ssl: false });
  try {
    await pool.query(
      "update public.audit_logs set action = 'deliberately-mutated' where id = 9007199254740995",
    );
    try {
      runVerification(targetUrl, archiveDirectory);
    } catch (error) {
      const message = `${error?.stderr ?? ""}${error?.message ?? ""}`;
      if (message.includes("domestic_verify_stable_fields_digest_mismatch:audit_logs")) {
        return;
      }
      throw error;
    } finally {
      await pool.query(
        "update public.audit_logs set action = 'created' where id = 9007199254740995",
      );
    }
  } finally {
    await pool.end();
  }
  throw new Error("domestic_data_digest_mutation_was_accepted");
}

try {
  docker([
    "run",
    "-d",
    "--rm",
    "--name",
    containerName,
    "-e",
    `POSTGRES_DB=${sourceDatabase}`,
    "-e",
    `POSTGRES_PASSWORD=${postgresPassword}`,
    "-p",
    "127.0.0.1::5432",
    image,
  ]);
  const port = mappedPort();
  await waitForPostgres(port);
  docker(["exec", containerName, "createdb", "-U", "postgres", targetDatabase]);

  const adminTargetUrl = databaseUrl(
    targetDatabase,
    "postgres",
    postgresPassword,
    port,
  );
  const sourceUrl = databaseUrl(
    sourceDatabase,
    "postgres",
    postgresPassword,
    port,
  );
  const targetUrl = databaseUrl(
    targetDatabase,
    migratorLogin,
    migratorPassword,
    port,
  );

  await initializeSource();
  await bootstrapTarget();

  const migration = runNode(
    migrationCli,
    ["up", "--confirm-domestic-target"],
    {
      DOMESTIC_DATABASE_URL: targetUrl,
      DOMESTIC_EXPECTED_DATABASE: targetDatabase,
    },
  );
  if (!migration.includes("domestic_migrations_applied:0001,0002")) {
    throw new Error("domestic_data_target_migration_result_unexpected");
  }

  archiveParent = await mkdtemp(path.join(tmpdir(), "mshcode-domestic-data-"));
  const archiveDirectory = path.join(archiveParent, "archive");
  runNode(exportCli, ["--confirm-read-only-source", "--output", archiveDirectory], {
    SOURCE_DATABASE_URL: sourceUrl,
    SOURCE_EXPECTED_DATABASE: sourceDatabase,
  });
  runNode(importCli, ["--confirm-empty-target", "--archive", archiveDirectory], {
    DOMESTIC_DATABASE_URL: targetUrl,
    DOMESTIC_EXPECTED_DATABASE: targetDatabase,
  });

  const firstVerification = runVerification(targetUrl, archiveDirectory);
  if (!firstVerification.includes("domestic_archive_verified:tables=24")) {
    throw new Error("domestic_data_first_verification_result_unexpected");
  }

  process.stdout.write(
    execute("corepack", ["pnpm", "exec", "vitest", "run", integrationTest], {
      env: {
        ...process.env,
        DOMESTIC_DATA_TEST_DATABASE_URL: adminTargetUrl,
      },
    }),
  );

  await assertMutationRejected(adminTargetUrl, targetUrl, archiveDirectory);
  const restoredVerification = runVerification(targetUrl, archiveDirectory);
  if (!restoredVerification.includes("domestic_archive_verified:tables=24")) {
    throw new Error("domestic_data_restored_verification_result_unexpected");
  }

  console.log("domestic_data_rehearsal_passed");
  console.log(
    "source=read_only target=atomic counts=matched digests=matched foreign_keys=clean mutation=rejected",
  );
} finally {
  if (archiveParent) {
    await rm(archiveParent, { force: true, recursive: true });
  }
  try {
    docker(["rm", "-f", containerName]);
  } catch {
    // The disposable container may not have started or may already be gone.
  }
}
