import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const image = "postgres:17-alpine";
const database = "mshcode_domestic_schema_generator";
const migrationOutput = "database/domestic/migrations/0001_domestic_schema.sql";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(__dirname, "../..");
const compatibilityFixture = path.join(__dirname, "source-compatibility.sql");
const cleanupFixture = path.join(__dirname, "cleanup-domestic-schema.sql");
const migrationDirectory = path.join(rootDirectory, "supabase/migrations");
const outputPath = path.join(rootDirectory, migrationOutput);
const containerName = `mshcode-domestic-schema-${process.pid}-${Date.now()}`;

function docker(args, options = {}) {
  return execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    ...options,
  });
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForPostgres() {
  const deadline = Date.now() + 60_000;

  while (Date.now() < deadline) {
    try {
      docker(["exec", containerName, "pg_isready", "-U", "postgres", "-d", database]);
      return;
    } catch {
      await sleep(500);
    }
  }

  throw new Error("Timed out waiting for the domestic schema generator database.");
}

function runSql(sql) {
  docker(
    [
      "exec",
      "-i",
      containerName,
      "psql",
      "-U",
      "postgres",
      "-d",
      database,
      "-v",
      "ON_ERROR_STOP=1",
      "-f",
      "-",
    ],
    { input: sql },
  );
}

function sanitizeDump(dump) {
  const sanitized = dump
    .split("\n")
    .filter((line) => !line.startsWith("\\"))
    .filter((line) => !/^SET\b/i.test(line))
    .filter((line) => !/^SELECT pg_catalog\.set_config\(/i.test(line))
    .map((line) =>
      line === "CREATE SCHEMA public;" ? "CREATE SCHEMA IF NOT EXISTS public;" : line,
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return [
    "-- WARNING: Generated from ordered supabase/migrations/*.sql.",
    "-- This file must not be edited manually. Run pnpm run db:domestic:generate-schema.",
    "",
    sanitized,
    "",
  ].join("\n");
}

async function migrationFiles() {
  const entries = await readdir(migrationDirectory, { withFileTypes: true });

  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => path.join(migrationDirectory, entry.name))
    .sort();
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
    "POSTGRES_PASSWORD=postgres",
    image,
  ]);
  await waitForPostgres();

  runSql(await readFile(compatibilityFixture, "utf8"));

  for (const migrationFile of await migrationFiles()) {
    runSql(await readFile(migrationFile, "utf8"));
  }

  runSql(await readFile(cleanupFixture, "utf8"));

  const dump = docker([
    "exec",
    containerName,
    "pg_dump",
    "-U",
    "postgres",
    "-d",
    database,
    "--schema-only",
    "--schema=public",
    "--no-owner",
    "--no-privileges",
  ]);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, sanitizeDump(dump), "utf8");
} finally {
  try {
    docker(["rm", "-f", containerName]);
  } catch {
    // The container may not have started or may already be gone.
  }
}
