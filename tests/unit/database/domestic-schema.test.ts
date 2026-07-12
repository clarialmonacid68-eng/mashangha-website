import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.resolve(
  __dirname,
  "../../../database/domestic/migrations/0001_domestic_schema.sql",
);

const expectedTables = [
  "audit_logs",
  "auth_email_tokens",
  "auth_identities",
  "auth_sessions",
  "deliveries",
  "demand_attachments",
  "demands",
  "developer_profiles",
  "dispute_evidence",
  "disputes",
  "notifications",
  "order_attachments",
  "order_messages",
  "order_status_history",
  "orders",
  "payments",
  "product_purchases",
  "product_secrets",
  "products",
  "profiles",
  "profit_shares",
  "quotes",
  "refunds",
  "reviews",
  "supplement_orders",
  "user_roles",
];

const allowedFunctions = [
  "set_updated_at",
  "auth_set_updated_at",
  "create_domestic_identity_with_customer_role",
  "create_domestic_session",
  "replace_auth_email_token",
  "reset_domestic_password",
  "revoke_auth_session",
  "verify_domestic_email_token",
];

function normalizeSql(sql: string) {
  return sql
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

describe("domestic schema baseline", () => {
  it("contains only the required domestic database contract", async () => {
    const rawSql = await readFile(schemaPath, "utf8");
    const sql = normalizeSql(rawSql);

    expect(rawSql).not.toMatch(
      /-- PostgreSQL database dump|-- Dumped (?:from database|by pg_dump) version/,
    );
    const actualTables = [
      ...sql.matchAll(/create table public\.([a-z0-9_]+)\s*\(/g),
    ].map((match) => match[1]);
    expect(actualTables.sort()).toEqual(expectedTables.sort());
    expect(sql).toContain(
      "foreign key (id) references public.auth_identities(id) on delete cascade",
    );
    expect(sql).not.toMatch(
      /auth\.uid|auth\.users|storage\.|\b(?:anon|authenticated|service_role)\b/,
    );
    expect(sql).not.toMatch(/create policy|enable row level security/);

    const generatedFunctions = [
      ...sql.matchAll(/create function public\.([a-z0-9_]+)\(/g),
    ].map((match) => match[1]);
    expect(generatedFunctions.sort()).toEqual(allowedFunctions.sort());
  });
});
