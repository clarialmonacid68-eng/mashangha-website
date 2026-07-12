import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.resolve(
  __dirname,
  "../../../database/domestic/migrations/0001_domestic_schema.sql",
);
const roleBootstrapPath = path.resolve(
  __dirname,
  "../../../database/domestic/bootstrap-roles.sql",
);
const applicationPermissionsPath = path.resolve(
  __dirname,
  "../../../database/domestic/migrations/0002_application_permissions.sql",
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

const applicationAuthFunctions = [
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
    expect(sql).toMatch(/^set check_function_bodies = false;/);
    expect(sql).toMatch(/set check_function_bodies = true;$/);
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

describe("domestic database roles", () => {
  it("bootstraps separate migrator and application logins without stored secrets", async () => {
    const sql = normalizeSql(await readFile(roleBootstrapPath, "utf8"));

    expect(sql).toContain("\\set on_error_stop on");
    expect(sql).toContain("create role mshcode_migrator nologin");
    expect(sql).toContain("create role mshcode_app nologin");
    expect(sql).toContain("pg_temp.assert_limited_group_role");
    expect(sql).toContain("pg_temp.assert_compatible_login");
    expect(sql).toContain("pg_has_role");
    expect(sql).toContain("rolsuper");
    expect(sql).toContain("cross_role_membership");
    expect(sql).toContain("grant create on database %i to mshcode_migrator");
    expect(sql).toContain("alter schema public owner to mshcode_migrator");

    for (const variable of [
      "migrator_login",
      "migrator_password",
      "app_login",
      "app_password",
    ]) {
      expect(sql).toContain(`:'${variable}'`);
    }

    expect(sql).not.toMatch(/password\s+'[^']+'/);
  });

  it("grants application DML but isolates schema changes and the migration ledger", async () => {
    const sql = normalizeSql(await readFile(applicationPermissionsPath, "utf8"));

    expect(sql).toContain("revoke create on schema public from public");
    expect(sql).toContain("grant usage on schema public to mshcode_app");
    expect(sql).toContain(
      "grant select, insert, update, delete on all tables in schema public to mshcode_app",
    );
    expect(sql).toContain(
      "grant usage, select on all sequences in schema public to mshcode_app",
    );
    expect(sql).toContain(
      "revoke all on table public.domestic_schema_migrations from mshcode_app",
    );
    expect(sql).toContain("revoke execute on all functions in schema public from public");
    expect(sql).toContain(
      "revoke execute on all functions in schema public from mshcode_app",
    );
    expect(sql).toContain(
      "alter default privileges for role mshcode_migrator in schema public",
    );

    const grantedFunctions = [
      ...sql.matchAll(
        /grant execute on function public\.([a-z0-9_]+)\([^;]+?\) to mshcode_app/g,
      ),
    ].map((match) => match[1]);
    expect(grantedFunctions.sort()).toEqual(applicationAuthFunctions.sort());
  });
});
