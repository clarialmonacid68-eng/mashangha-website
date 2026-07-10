import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const schema = readFileSync(
  join(process.cwd(), "docs/deployment/generated/domestic-auth-schema.sql"),
  "utf8",
);

describe("domestic Auth atomic SQL", () => {
  it("defines atomic verify and reset functions", () => {
    expect(schema).toContain("function public.verify_domestic_email_token");
    expect(schema).toContain("function public.reset_domestic_password");
    expect(schema).toContain("status = 'active'");
    expect(schema).toContain("set revoked_at = coalesce(revoked_at, now())");
    expect(schema).toContain("where auth_sessions.identity_id = reset_identity_id");
  });
});
