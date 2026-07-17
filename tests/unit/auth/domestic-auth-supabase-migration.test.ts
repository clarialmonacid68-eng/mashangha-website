import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const migrationPath = join(
  process.cwd(),
  "supabase/migrations/202607100003_domestic_auth_atomic_rpcs.sql",
);
const supabaseRepositoryPath = join(
  process.cwd(),
  "lib/auth/repositories/supabase.ts",
);
const migration = existsSync(migrationPath)
  ? readFileSync(migrationPath, "utf8").toLowerCase()
  : "";
const supabaseRepository = existsSync(supabaseRepositoryPath)
  ? readFileSync(supabaseRepositoryPath, "utf8")
  : "";
const normalizedMigration = migration.replace(/\s+/g, " ");

const signatures = {
  create_domestic_session: "uuid, text, timestamp with time zone, text",
  reset_domestic_password: "text, text",
  verify_domestic_email_token: "text",
} as const;

function functionDefinition(name: keyof typeof signatures) {
  const match = migration.match(
    new RegExp(
      `create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`,
    ),
  );

  expect(match, `${name} definition`).not.toBeNull();
  return match?.[0] ?? "";
}

function rpcArgumentNames(name: keyof typeof signatures) {
  const match = supabaseRepository.match(
    new RegExp(`rpc\\(\\s*"${name}",\\s*\\{([\\s\\S]*?)\\}\\s*,?\\s*\\)`),
  );

  expect(match, `${name} Supabase RPC call`).not.toBeNull();
  return Array.from(
    (match?.[1] ?? "").matchAll(/\b(target_[a-z_]+)\s*:/g),
    ([, key]) => key,
  ).sort();
}

describe("domestic Auth Supabase atomic RPC migration", () => {
  it("exists as the next versioned migration and defines the exact RPC signatures", () => {
    expect(existsSync(migrationPath)).toBe(true);
    expect(migration).toMatch(
      /function public\.verify_domestic_email_token\(\s*target_token_hash text\s*\)/,
    );
    expect(migration).toMatch(
      /function public\.create_domestic_session\(\s*target_identity_id uuid,\s*target_session_hash text,\s*target_expires_at timestamptz,\s*target_expected_password_hash text\s*\)/,
    );
    expect(migration).toMatch(
      /function public\.reset_domestic_password\(\s*target_token_hash text,\s*target_password_hash text\s*\)/,
    );
  });

  it("keeps versioned RPC argument names aligned with the Supabase repository", () => {
    expect(existsSync(supabaseRepositoryPath)).toBe(true);
    expect(rpcArgumentNames("verify_domestic_email_token")).toEqual([
      "target_token_hash",
    ]);
    expect(rpcArgumentNames("create_domestic_session")).toEqual([
      "target_expected_password_hash",
      "target_expires_at",
      "target_identity_id",
      "target_session_hash",
    ]);
    expect(rpcArgumentNames("reset_domestic_password")).toEqual([
      "target_password_hash",
      "target_token_hash",
    ]);
  });

  it("hardens every RPC and uses fully qualified Auth tables", () => {
    const verify = functionDefinition("verify_domestic_email_token");
    const createSession = functionDefinition("create_domestic_session");
    const resetPassword = functionDefinition("reset_domestic_password");

    for (const definition of [verify, createSession, resetPassword]) {
      expect(definition).toContain("security definer");
      expect(definition).toContain("set search_path = ''");
    }

    expect(verify).toContain("update public.auth_email_tokens");
    expect(verify).toContain("update public.auth_identities");
    expect(createSession).toContain("insert into public.auth_sessions");
    expect(createSession).toContain("from public.auth_identities ai");
    expect(resetPassword).toContain("update public.auth_email_tokens");
    expect(resetPassword).toContain("update public.auth_identities");
    expect(resetPassword).toContain("update public.auth_sessions");
  });

  it("preserves wall-clock token claims and Session/reset serialization", () => {
    const verify = functionDefinition("verify_domestic_email_token");
    const createSession = functionDefinition("create_domestic_session");
    const resetPassword = functionDefinition("reset_domestic_password");

    for (const definition of [verify, resetPassword]) {
      expect(definition).toContain("set consumed_at = clock_timestamp()");
      expect(definition).toContain("expires_at > clock_timestamp()");
    }
    expect(verify).toContain(
      "email_verified_at = coalesce(email_verified_at, clock_timestamp())",
    );
    expect(resetPassword).toContain(
      "set revoked_at = coalesce(revoked_at, clock_timestamp())",
    );
    expect(verify).not.toContain("now()");
    expect(resetPassword).not.toContain("now()");

    expect(createSession).toContain(
      "hashtextextended(target_identity_id::text || ':auth_session', 0)",
    );
    expect(createSession).toContain(
      "ai.password_hash = target_expected_password_hash",
    );
    expect(resetPassword).toContain(
      "hashtextextended(reset_identity_id::text || ':auth_session', 0)",
    );
    expect(resetPassword).toContain(
      "set revoked_at = coalesce(revoked_at, clock_timestamp())",
    );
    expect(resetPassword).toContain(
      "where auth_sessions.identity_id = reset_identity_id",
    );
  });

  it("allows execution only for service_role with exact signature grants", () => {
    for (const [name, signature] of Object.entries(signatures)) {
      expect(normalizedMigration).toContain(
        `revoke execute on function public.${name}(${signature}) from public, anon, authenticated;`,
      );
      expect(normalizedMigration).toContain(
        `grant execute on function public.${name}(${signature}) to service_role;`,
      );
    }

    expect(migration).not.toMatch(
      /grant execute on function public\.(?:verify_domestic_email_token|create_domestic_session|reset_domestic_password)\([^)]+\) to (?:public|anon|authenticated)/,
    );
  });
});
