import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Pool } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const connectionString = process.env.CUTOVER_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;

const fixture = source(
  "docs/deployment/generated/domestic-auth-local-fixture.sql",
);
const legacyAtomicRpcs = source(
  "supabase/migrations/202607100003_domestic_auth_atomic_rpcs.sql",
);
const bootstrap = source(
  "supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql",
);
const hardening = source(
  "supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql",
);
const cutover = source(
  "supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql",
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
  await pool.query(hardening);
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

  it("rejects replay of the superseded Auth RPC migration", async () => {
    await expect(runScript(legacyAtomicRpcs)).rejects.toThrow(
      /domestic_auth_atomic_rpcs_superseded_use_202607110002/,
    );
  });

  it("does not activate a disabled identity or consume its verification token", async () => {
    const identityId = "00000000-0000-4000-8000-000000000001";

    await pool?.query(
      `update public.auth_identities
       set status = 'disabled', email_verified_at = null
       where id = $1`,
      [identityId],
    );
    await pool?.query(
      `insert into public.auth_email_tokens
         (identity_id, purpose, token_hash, expires_at)
       values ($1, 'email_verification', $2, clock_timestamp() + interval '1 hour')`,
      [identityId, "disabled-verification-token"],
    );

    const result = await pool?.query<{ identity_id: string }>(
      "select identity_id from public.verify_domestic_email_token($1)",
      ["disabled-verification-token"],
    );
    const identity = await pool?.query<{
      email_verified_at: Date | null;
      status: string;
    }>(
      `select email_verified_at, status
       from public.auth_identities
       where id = $1`,
      [identityId],
    );
    const token = await pool?.query<{ consumed_at: Date | null }>(
      `select consumed_at
       from public.auth_email_tokens
       where token_hash = $1`,
      ["disabled-verification-token"],
    );

    expect(result?.rows).toEqual([]);
    expect(identity?.rows[0]).toEqual({
      email_verified_at: null,
      status: "disabled",
    });
    expect(token?.rows[0]?.consumed_at).toBeNull();
  });

  it("activates a pending identity exactly once", async () => {
    const identityId = "00000000-0000-4000-8000-000000000001";

    await pool?.query(
      `update public.auth_identities
       set status = 'pending_verification', email_verified_at = null
       where id = $1`,
      [identityId],
    );
    await pool?.query(
      `insert into public.auth_email_tokens
         (identity_id, purpose, token_hash, expires_at)
       values ($1, 'email_verification', $2, clock_timestamp() + interval '1 hour')`,
      [identityId, "pending-verification-token"],
    );

    const first = await pool?.query<{ identity_id: string }>(
      "select identity_id from public.verify_domestic_email_token($1)",
      ["pending-verification-token"],
    );
    const second = await pool?.query<{ identity_id: string }>(
      "select identity_id from public.verify_domestic_email_token($1)",
      ["pending-verification-token"],
    );
    const identity = await pool?.query<{ status: string }>(
      "select status from public.auth_identities where id = $1",
      [identityId],
    );

    expect(first?.rows).toEqual([{ identity_id: identityId }]);
    expect(second?.rows).toEqual([]);
    expect(identity?.rows[0]?.status).toBe("active");
  });

  it("serializes password reset with Session creation and revokes the race Session", async () => {
    const identityId = "00000000-0000-4000-8000-000000000001";
    const oldHash = "pbkdf2_sha256$210000$old$hash";
    const newHash = "pbkdf2_sha256$210000$new$hash";

    await pool?.query(
      `update public.auth_identities
       set status = 'active',
           email_verified_at = clock_timestamp(),
           password_hash = $2,
           password_reset_required = false
       where id = $1`,
      [identityId, oldHash],
    );
    await pool?.query(
      `insert into public.auth_email_tokens
         (identity_id, purpose, token_hash, expires_at)
       values ($1, 'password_reset', $2, clock_timestamp() + interval '1 hour')`,
      [identityId, "race-reset-token"],
    );

    const [session, reset] = await Promise.all([
      pool?.query<{ created: boolean }>(
        `select public.create_domestic_session(
           $1, $2, clock_timestamp() + interval '1 day', $3
         ) as created`,
        [identityId, "race-session-hash", oldHash],
      ),
      pool?.query<{ identity_id: string }>(
        "select identity_id from public.reset_domestic_password($1, $2)",
        ["race-reset-token", newHash],
      ),
    ]);
    const identity = await pool?.query<{
      password_hash: string;
      password_reset_required: boolean;
    }>(
      `select password_hash, password_reset_required
       from public.auth_identities
       where id = $1`,
      [identityId],
    );
    const activeSessions = await pool?.query<{ count: string }>(
      `select count(*)::text as count
       from public.auth_sessions
       where identity_id = $1 and revoked_at is null`,
      [identityId],
    );

    expect(session).toBeDefined();
    expect(reset?.rows).toEqual([{ identity_id: identityId }]);
    expect(identity?.rows[0]).toEqual({
      password_hash: newHash,
      password_reset_required: false,
    });
    expect(activeSessions?.rows[0]?.count).toBe("0");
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
