import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const connectionString = process.env.CUTOVER_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;

const fixture = source(
  "docs/deployment/generated/domestic-auth-local-fixture.sql",
);
const bootstrap = source(
  "supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql",
);
const cutover = source(
  "supabase/migrations/202607110002_domestic_auth_profiles_cutover.sql",
);
const rollback = source(
  "docs/deployment/generated/domestic-auth-cutover-rollback.sql",
);

function source(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8");
}

function assertSafeTarget(value: string | undefined) {
  if (!value) return;

  const target = new URL(value);
  if (
    target.protocol !== "postgres:" ||
    !new Set(["127.0.0.1", "::1", "localhost"]).has(target.hostname) ||
    target.search !== "" ||
    target.pathname !== "/mshcode_cutover_test"
  ) {
    throw new Error("refusing_unsafe_cutover_test_database_url");
  }
}

assertSafeTarget(connectionString);

const pool = connectionString
  ? new Pool({ connectionString, max: 4, ssl: false })
  : undefined;

async function resetFixture() {
  if (!pool) throw new Error("cutover_test_pool_missing");

  await pool.query(`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role service_role nologin;
      end if;
    end;
    $$;
  `);
  await pool.query(`
    drop schema if exists auth cascade;
    drop schema if exists public cascade;
    create schema public;
  `);
  await pool.query(fixture);
  await pool.query(bootstrap);
}

async function runScript(script: string) {
  if (!pool) throw new Error("cutover_test_pool_missing");

  const client = await pool.connect();
  try {
    return await client.query(script);
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

integrationDescribe("domestic Auth production FK cutover", () => {
  beforeEach(async () => {
    await resetFixture();
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("rejects a competing profile-id foreign key", async () => {
    await pool?.query(`
      alter table public.profiles
      add constraint profiles_id_auth_users_extra_fkey
      foreign key (id) references auth.users(id) on delete cascade
    `);

    await expect(runScript(cutover)).rejects.toThrow(
      /competing_profile_id_foreign_keys/,
    );
  });

  it("rejects profiles_id_fkey when it constrains the wrong column", async () => {
    await pool?.query(`
      alter table public.profiles drop constraint profiles_id_fkey;
      alter table public.profiles add column identity_ref uuid;
      update public.profiles set identity_ref = id;
      alter table public.profiles
        add constraint profiles_id_fkey
        foreign key (identity_ref) references auth.users(id) on delete cascade;
    `);

    await expect(runScript(cutover)).rejects.toThrow(
      /profiles_id_fkey_definition_unexpected/,
    );
  });

  it("reruns after auth.users is removed from an already-cut-over database", async () => {
    await runScript(cutover);
    await pool?.query("drop table auth.users cascade");

    await expect(runScript(cutover)).resolves.toBeDefined();
  });

  it("uses parent-before-child locks so concurrent registration does not deadlock", async () => {
    if (!pool) throw new Error("cutover_test_pool_missing");

    const identityId = "00000000-0000-4000-8000-000000000088";
    await pool.query(
      `insert into auth.users (id, email) values ($1, $2)`,
      [identityId, "cutover-lock@example.invalid"],
    );

    const writer = await pool.connect();
    const migrator = await pool.connect();

    try {
      await writer.query("begin");
      await writer.query(
        `insert into public.auth_identities
          (id, email, password_hash, email_verified_at, status)
         values ($1, $2, $3, clock_timestamp(), 'active')`,
        [
          identityId,
          "cutover-lock@example.invalid",
          "pbkdf2_sha256$210000$cutover$hash",
        ],
      );

      const migration = migrator.query(cutover).then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      await new Promise((resolve) => setTimeout(resolve, 150));

      await writer.query(
        `insert into public.profiles (id, display_name)
         values ($1, 'Cutover lock test')`,
        [identityId],
      );
      await writer.query("commit");

      const migrationResult = await migration;
      if ("error" in migrationResult) throw migrationResult.error;
      expect(migrationResult.value).toBeDefined();
    } finally {
      await writer.query("rollback").catch(() => undefined);
      await migrator.query("rollback").catch(() => undefined);
      writer.release();
      migrator.release();
    }
  }, 10_000);

  it("keeps forward and rollback idempotent with exact FK definitions", async () => {
    await runScript(cutover);
    await runScript(cutover);

    const domestic = await pool?.query<{ definition: string }>(`
      select pg_get_constraintdef(c.oid) as definition
      from pg_catalog.pg_constraint c
      where c.conrelid = 'public.profiles'::regclass
        and c.conname = 'profiles_id_fkey'
    `);
    expect(domestic?.rows[0]?.definition).toContain(
      "FOREIGN KEY (id) REFERENCES auth_identities(id) ON DELETE CASCADE",
    );

    await runScript(rollback);
    await runScript(rollback);

    const legacy = await pool?.query<{ definition: string }>(`
      select pg_get_constraintdef(c.oid) as definition
      from pg_catalog.pg_constraint c
      where c.conrelid = 'public.profiles'::regclass
        and c.conname = 'profiles_id_fkey'
    `);
    expect(legacy?.rows[0]?.definition).toContain(
      "FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE",
    );
  });
});
