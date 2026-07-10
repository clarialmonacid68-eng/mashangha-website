import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const schema = readFileSync(
  join(process.cwd(), "docs/deployment/generated/domestic-auth-schema.sql"),
  "utf8",
);

function functionDefinition(name: string) {
  const match = schema.match(
    new RegExp(
      `create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`,
    ),
  );

  expect(match, `${name} definition`).not.toBeNull();
  return match?.[0] ?? "";
}

describe("domestic Auth atomic SQL", () => {
  it("defines atomic verify and reset functions", () => {
    expect(schema).toContain("function public.verify_domestic_email_token");
    expect(schema).toContain("function public.reset_domestic_password");
    expect(schema).toContain("status = 'active'");
    expect(schema).toContain("set revoked_at = coalesce(revoked_at, now())");
    expect(schema).toContain("where auth_sessions.identity_id = reset_identity_id");
  });

  it("uses wall-clock time when claiming email tokens", () => {
    const verifyFunction = functionDefinition("verify_domestic_email_token");
    const resetFunction = functionDefinition("reset_domestic_password");

    for (const definition of [verifyFunction, resetFunction]) {
      expect(definition).toContain("set consumed_at = clock_timestamp()");
      expect(definition).toContain("and expires_at > clock_timestamp()");
    }
  });

  it("serializes Session creation with password reset", () => {
    const createSessionFunction = functionDefinition("create_domestic_session");
    const resetFunction = functionDefinition("reset_domestic_password");
    const sharedLock =
      "hashtextextended(target_identity_id::text || ':auth_session', 0)";

    expect(createSessionFunction).toContain("returns boolean");
    expect(createSessionFunction).toContain(sharedLock);
    expect(createSessionFunction).toContain(
      "ai.password_hash = target_expected_password_hash",
    );
    expect(createSessionFunction).toContain("ai.status = 'active'");
    expect(createSessionFunction).toContain("ai.email_verified_at is not null");
    expect(resetFunction).toContain(
      "hashtextextended(reset_identity_id::text || ':auth_session', 0)",
    );
  });
});
