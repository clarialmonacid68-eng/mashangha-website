#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const image =
  "postgres:17-alpine@sha256:742f40ea20b9ff2ff31db5458d127452988a2164df9e17441e191f3b72252193";
const database = "mshcode_domestic_notification_test";
const postgresPassword = "local_notification_admin_password";
const migratorLogin = "mshcode_notification_migrator_test";
const migratorPassword = "local_notification_migrator_password";
const appLogin = "mshcode_notification_app_test";
const appPassword = "local_notification_app_password";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(__dirname, "..");
const bootstrapPath = path.join(
  rootDirectory,
  "database/domestic/bootstrap-roles.sql",
);
const migrationCli = path.join(rootDirectory, "scripts/domestic-db/migrate.mjs");
const integrationTest = "tests/integration/notifications/postgres-workflow.test.ts";
const containerName = `mshcode-domestic-notification-${process.pid}-${Date.now()}`;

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
  throw new Error("domestic_notification_rehearsal_database_timeout");
}

function mappedPort() {
  const output = docker(["port", containerName, "5432/tcp"]).trim();
  const match = output.match(/127\.0\.0\.1:(\d+)$/m);
  if (!match) throw new Error("domestic_notification_rehearsal_port_missing");
  return match[1];
}

function databaseUrl(user, password, port) {
  const url = new URL(`postgres://127.0.0.1:${port}/${database}`);
  url.username = user;
  url.password = password;
  return url.toString();
}

async function bootstrapRoles() {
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
    ],
    { input: sql },
  );
  if (!output.includes("COMMIT")) {
    throw new Error("domestic_notification_role_bootstrap_not_committed");
  }
}

function runMigrations(connectionString) {
  const output = execute(
    process.execPath,
    [migrationCli, "up", "--confirm-domestic-target"],
    {
      env: {
        ...process.env,
        DOMESTIC_DATABASE_URL: connectionString,
        DOMESTIC_EXPECTED_DATABASE: database,
      },
    },
  );
  if (!output.includes("domestic_migrations_applied:0001,0002")) {
    throw new Error("domestic_notification_migration_result_unexpected");
  }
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
  const migratorUrl = databaseUrl(migratorLogin, migratorPassword, port);
  const appUrl = databaseUrl(appLogin, appPassword, port);

  await bootstrapRoles();
  runMigrations(migratorUrl);
  process.stdout.write(
    execute("corepack", ["pnpm", "exec", "vitest", "run", integrationTest], {
      env: {
        ...process.env,
        DOMESTIC_NOTIFICATION_TEST_DATABASE_URL: appUrl,
      },
    }),
  );

  console.log("domestic_notification_rehearsal_passed");
  console.log(
    "role=application recipient_isolation=verified event_deduplication=verified suspended_guard=verified best_effort_boundary=verified payment_routes=closed",
  );
} finally {
  try {
    docker(["rm", "-f", containerName]);
  } catch {
    // The disposable container may not have started or may already be gone.
  }
}
