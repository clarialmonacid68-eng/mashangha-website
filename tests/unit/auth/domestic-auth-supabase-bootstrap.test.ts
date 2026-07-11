import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const migrationPath = join(
  process.cwd(),
  "supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql",
);
const migration = existsSync(migrationPath)
  ? readFileSync(migrationPath, "utf8").toLowerCase()
  : "";
const normalized = migration.trim().replace(/\s+/g, " ");

const rpcSignatures = {
  create_domestic_identity_with_customer_role:
    "uuid, text, text, text, text, timestamp with time zone",
  create_domestic_session: "uuid, text, timestamp with time zone, text",
  replace_auth_email_token: "uuid, text, text, timestamp with time zone",
  reset_domestic_password: "text, text",
  revoke_auth_session: "text",
  verify_domestic_email_token: "text",
} as const;

describe("domestic Auth Supabase production bootstrap", () => {
  it("exists, is transactional, and creates the three additive Auth tables", () => {
    expect(existsSync(migrationPath)).toBe(true);
    expect(normalized).toMatch(/^begin;/);
    expect(normalized).toMatch(/commit;$/);

    for (const table of [
      "auth_identities",
      "auth_email_tokens",
      "auth_sessions",
    ]) {
      expect(normalized).toContain(`create table if not exists public.${table}`);
    }
  });

  it("backfills matching Supabase users but deliberately leaves the live profile FK unchanged", () => {
    expect(normalized).toContain("from auth.users au join public.profiles p on p.id = au.id");
    expect(normalized).toContain("profiles_without_email");
    expect(normalized).toContain("profiles_without_auth_identities");
    expect(normalized).toContain("pbkdf2_sha256$1$supabase_migrated$reset_required");
    expect(normalized).toContain("password_reset_required");
    expect(normalized).not.toContain("alter table public.profiles");
    expect(normalized).not.toContain("drop constraint if exists profiles_id_fkey");
  });

  it("requires migrated users to reset their password before a Session can be created", () => {
    expect(normalized).toContain("and not ai.password_reset_required");
    expect(normalized).toContain("password_reset_required = false");
    expect(normalized).toMatch(
      /'pbkdf2_sha256\$1\$supabase_migrated\$reset_required',\s*true,/,
    );
  });

  it("does not update an unchanged backfilled identity on rerun", () => {
    expect(normalized).toContain("on conflict (id) do update");
    expect(normalized).toContain("where existing_identity.email is distinct from excluded.email");
  });

  it("defines every repository RPC as a hardened security-definer function", () => {
    for (const name of Object.keys(rpcSignatures)) {
      const definition = migration.match(
        new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`),
      )?.[0];

      expect(definition, `${name} definition`).toBeDefined();
      expect(definition).toContain("security definer");
      expect(definition).toContain("set search_path = ''");
    }
  });

  it("allows Auth table and RPC access only to service_role", () => {
    for (const table of [
      "auth_identities",
      "auth_email_tokens",
      "auth_sessions",
    ]) {
      expect(normalized).toContain(
        `revoke all on table public.${table} from public, anon, authenticated;`,
      );
      expect(normalized).toContain(
        `grant select, insert, update, delete on table public.${table} to service_role;`,
      );
    }

    for (const [name, signature] of Object.entries(rpcSignatures)) {
      expect(normalized).toContain(
        `revoke execute on function public.${name}(${signature}) from public, anon, authenticated;`,
      );
      expect(normalized).toContain(
        `grant execute on function public.${name}(${signature}) to service_role;`,
      );
    }
  });
});
