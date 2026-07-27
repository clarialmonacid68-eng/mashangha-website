import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const migrationPath = join(
  process.cwd(),
  "supabase/migrations/202607270001_authenticated_password_change.sql",
);
const generatedSchemaPath = join(
  process.cwd(),
  "docs/deployment/generated/domestic-auth-schema.sql",
);
const migration = existsSync(migrationPath)
  ? readFileSync(migrationPath, "utf8").toLowerCase()
  : "";
const generatedSchema = readFileSync(generatedSchemaPath, "utf8").toLowerCase();
const normalizedMigration = migration.replace(/--.*$/gm, "").replace(/\s+/g, " ");

function functionDefinition(source: string, name: string) {
  const match = source.match(
    new RegExp(
      `create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`,
    ),
  );

  expect(match, `${name} definition`).not.toBeNull();
  return match?.[0] ?? "";
}

describe("domestic authenticated password-change SQL", () => {
  it("defines a service-role-only atomic RPC in the forward migration", () => {
    expect(existsSync(migrationPath)).toBe(true);
    expect(migration).toMatch(
      /function public\.change_domestic_password\(\s*target_identity_id uuid,\s*target_expected_password_hash text,\s*target_password_hash text\s*\)/,
    );

    const definition = functionDefinition(migration, "change_domestic_password");
    expect(definition).toContain("returns boolean");
    expect(definition).toContain("security definer");
    expect(definition).toContain("set search_path = ''");
    expect(definition).toContain(
      "pg_catalog.hashtextextended(target_identity_id::text || ':auth_session', 0)",
    );
    expect(definition).toContain("and password_hash = target_expected_password_hash");
    expect(definition).toContain("and status = 'active'");
    expect(definition).toContain("update public.auth_sessions");
    expect(definition).toContain("and revoked_at is null");
    expect(definition).toContain(
      "set revoked_at = coalesce(revoked_at, clock_timestamp())",
    );
    expect(normalizedMigration).toContain(
      "revoke execute on function public.change_domestic_password(uuid, text, text) from public, anon, authenticated;",
    );
    expect(normalizedMigration).toContain(
      "grant execute on function public.change_domestic_password(uuid, text, text) to service_role;",
    );
  });

  it("keeps the TencentDB bootstrap schema aligned with the password-change contract", () => {
    const definition = functionDefinition(
      generatedSchema,
      "change_domestic_password",
    );

    expect(definition).toContain("target_expected_password_hash text");
    expect(definition).toContain(
      "hashtextextended(target_identity_id::text || ':auth_session', 0)",
    );
    expect(definition).toContain("and password_hash = target_expected_password_hash");
    expect(definition).toContain("update public.auth_sessions");
    expect(definition).toContain("and revoked_at is null");
  });
});
