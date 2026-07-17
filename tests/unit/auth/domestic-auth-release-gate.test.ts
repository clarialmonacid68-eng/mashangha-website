import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const hardeningPath = join(
  process.cwd(),
  "supabase/migrations/202607110002_domestic_auth_release_gate_hardening.sql",
);
const cutoverPath = join(
  process.cwd(),
  "supabase/migrations/202607110003_domestic_auth_profiles_cutover.sql",
);
const legacyPath = join(
  process.cwd(),
  "supabase/migrations/202607100003_domestic_auth_atomic_rpcs.sql",
);
const read = (path: string) =>
  existsSync(path) ? readFileSync(path, "utf8").toLowerCase() : "";
const normalized = read(hardeningPath)
  .replace(/--.*$/gm, "")
  .replace(/\s+/g, " ");

function definition(name: string) {
  return read(hardeningPath).match(
    new RegExp(
      "create or replace function public\\." +
        name +
        "\\([\\s\\S]*?\\n\\$\\$;",
    ),
  )?.[0];
}

describe("domestic Auth release gate migration", () => {
  it("ships after the bootstrap and before the FK cutover", () => {
    expect(existsSync(hardeningPath)).toBe(true);
    expect(existsSync(cutoverPath)).toBe(true);
    expect(normalized.trim()).toMatch(/^begin;/);
    expect(normalized.trim()).toMatch(/commit;$/);
  });

  it("verifies only a locked pending identity", () => {
    const verify = definition("verify_domestic_email_token");

    expect(verify).toBeDefined();
    expect(verify).toContain("ai.status = 'pending_verification'");
    expect(verify).toContain("ai.email_verified_at is null");
    expect(verify).toContain("for update of token, ai");
    expect(verify).toContain("where id = verification_token_id");
    expect(verify).toContain("where id = verified_identity_id");
  });

  it("keeps migrated-password and Session revocation gates", () => {
    const createSession = definition("create_domestic_session");
    const resetPassword = definition("reset_domestic_password");

    expect(createSession).toContain("and not ai.password_reset_required");
    expect(resetPassword).toContain("password_reset_required = false");
    expect(resetPassword).toContain("update public.auth_sessions");
    expect(resetPassword).toContain("revoked_at is null");
    expect(createSession).toContain(":auth_session");
    expect(resetPassword).toContain(":auth_session");
  });

  it("keeps every RPC service-role-only", () => {
    for (const signature of [
      "verify_domestic_email_token(text)",
      "create_domestic_session(uuid, text, timestamp with time zone, text)",
      "reset_domestic_password(text, text)",
    ]) {
      expect(normalized).toContain(
        "revoke execute on function public." +
          signature +
          " from public, anon, authenticated;",
      );
      expect(normalized).toContain(
        "grant execute on function public." + signature + " to service_role;",
      );
    }
  });

  it("fails closed if the superseded migration is replayed after bootstrap", () => {
    const legacy = read(legacyPath);

    expect(legacy).toContain("to_regclass('public.auth_identities')");
    expect(legacy).toContain("password_reset_required");
    expect(legacy).toContain(
      "domestic_auth_atomic_rpcs_superseded_use_202607110002",
    );
  });
});

describe("domestic Auth release documentation", () => {
  const readProjectFile = (path: string) =>
    readFileSync(join(process.cwd(), path), "utf8").toLowerCase();

  it("uses hardening as the only production Auth RPC entrypoint", () => {
    const readme = readProjectFile("README.md");
    const adapter = readProjectFile(
      "docs/agent-handoffs/2026-07-10-codex-postgres-auth-adapter-result.md",
    );
    const checklist = readProjectFile(
      "docs/deployment/domestic-auth-production-cutover-checklist.md",
    );
    const bootstrapRecord = readProjectFile(
      "docs/deployment/production-domestic-auth-bootstrap-2026-07-11.md",
    );

    for (const document of [readme, adapter, checklist]) {
      expect(document).toContain(
        "202607110002_domestic_auth_release_gate_hardening.sql",
      );
    }
    expect(readme).toMatch(
      /do not manually reapply\s+`202607100003_domestic_auth_atomic_rpcs\.sql`/,
    );
    expect(adapter).toContain("superseded for production execution");
    expect(checklist).toContain(
      "202607110003_domestic_auth_profiles_cutover.sql",
    );
    for (const document of [readme, checklist, bootstrapRecord]) {
      expect(document).toMatch(
        /do not manually reapply\s+`202607110001_domestic_auth_supabase_bootstrap\.sql`/,
      );
    }
  });

  it("records reported production state without claiming a fresh recheck", () => {
    const record = readProjectFile(
      "docs/deployment/production-domestic-auth-bootstrap-2026-07-11.md",
    );

    expect(record).toContain("evidence source: total designer thread");
    expect(record).toContain("not independently reverified");
    expect(record).toContain("sha-256");
    expect(record).toContain("temporary access token");
    expect(record).not.toMatch(/supabase_service_role_key|postgres:\/\/|sbp_/);
  });
});
