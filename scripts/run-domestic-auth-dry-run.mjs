#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const dryRunSql = join(
  repoRoot,
  "docs/deployment/generated/domestic-auth-cutover-dry-run.sql",
);

const confirmationFlag = "--confirm-non-production";
const cloneDatabaseUrl = process.env.CLONE_DATABASE_URL;
const dockerPsqlContainer = process.env.DRY_RUN_PSQL_DOCKER_CONTAINER;
const dockerPsqlDatabase = process.env.DRY_RUN_PSQL_DOCKER_DATABASE ?? "mshcode_auth_dry_run";
const dockerPsqlUser = process.env.DRY_RUN_PSQL_DOCKER_USER ?? "postgres";

const preflightSql = `
select current_database() as database_name, current_user as db_user;
select to_regclass('auth.users') as auth_users_table;
select to_regclass('public.profiles') as profiles_table;
select to_regclass('public.user_roles') as user_roles_table;
select count(*) as profiles_count from public.profiles;
select count(*) as user_roles_count from public.user_roles;
select count(*) as auth_users_count from auth.users;
select count(*) as profiles_without_auth_users
from public.profiles p
left join auth.users au on au.id = p.id
where au.id is null;
select lower(email) as normalized_email, count(*) as duplicate_count
from auth.users
where email is not null
group by lower(email)
having count(*) > 1
order by duplicate_count desc, normalized_email
limit 20;
`;

const postCheckSql = `
select to_regclass('public.auth_identities') as auth_identities_after_dry_run;
select to_regclass('public.auth_email_tokens') as auth_email_tokens_after_dry_run;
select to_regclass('public.auth_sessions') as auth_sessions_after_dry_run;
select confrelid::regclass::text as profiles_fk_target
from pg_constraint
where conrelid = 'public.profiles'::regclass
  and conname = 'profiles_id_fkey';
`;

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

function psqlInvocation() {
  if (dockerPsqlContainer) {
    return {
      command: "docker",
      args: [
        "exec",
        "-i",
        dockerPsqlContainer,
        "psql",
        "-U",
        dockerPsqlUser,
        "-d",
        dockerPsqlDatabase,
        "--set",
        "ON_ERROR_STOP=1",
      ],
    };
  }

  return {
    command: "psql",
    args: [
      cloneDatabaseUrl,
      "--set",
      "ON_ERROR_STOP=1",
      "--no-password",
    ],
  };
}

function runPsql(label, input) {
  console.log(`\n== ${label} ==`);
  const invocation = psqlInvocation();
  const result = spawnSync(invocation.command, invocation.args, {
    cwd: repoRoot,
    env: process.env,
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });

  if (result.error) {
    fail(`${label} failed to start: ${result.error.message}`);
  }

  if (result.stdout) {
    process.stdout.write(result.stdout);
  }

  if (result.stderr) {
    process.stderr.write(result.stderr);
  }

  if (result.status !== 0) {
    fail(`${label} exited with code ${result.status}`);
  }
}

if (!process.argv.includes(confirmationFlag)) {
  fail(`Refusing to run without ${confirmationFlag}. This command is for a clone/test database only.`);
}

if (!cloneDatabaseUrl) {
  fail("Missing CLONE_DATABASE_URL. Do not use production DATABASE_URL for this dry-run.");
}

if (!existsSync(dryRunSql)) {
  fail(`Missing dry-run SQL file: ${dryRunSql}`);
}

const lowerUrl = cloneDatabaseUrl.toLowerCase();
if (lowerUrl.includes("production") || lowerUrl.includes("prod")) {
  fail("CLONE_DATABASE_URL looks production-like. Rename/use a clearly non-production clone URL before running.");
}

const dryRunSqlContent = readFileSync(dryRunSql, "utf8");

runPsql("Preflight checks", preflightSql);
runPsql("Domestic Auth cutover dry-run", dryRunSqlContent);
runPsql("Post dry-run rollback checks", postCheckSql);

console.log("\nDry-run command finished. Review the output above before preparing any production migration.");
