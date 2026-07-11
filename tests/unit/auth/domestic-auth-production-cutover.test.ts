import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const forwardPath = join(
  process.cwd(),
  "supabase/migrations/202607110002_domestic_auth_profiles_cutover.sql",
);
const rollbackPath = join(
  process.cwd(),
  "docs/deployment/generated/domestic-auth-cutover-rollback.sql",
);
const checklistPath = join(
  process.cwd(),
  "docs/deployment/domestic-auth-production-cutover-checklist.md",
);

function sql(path: string) {
  return existsSync(path) ? readFileSync(path, "utf8").toLowerCase() : "";
}

function normalized(path: string) {
  return sql(path).replace(/--.*$/gm, "").trim().replace(/\s+/g, " ");
}

function expectNoDestructiveDeletes(source: string) {
  expect(source).not.toMatch(
    /(?:delete\s+from|drop\s+table)\s+(?:auth\.users|public\.(?:profiles|user_roles|auth_identities|auth_email_tokens|auth_sessions))/,
  );
}

describe("domestic Auth production profile FK cutover", () => {
  it("ships a transactional forward migration with fail-closed prerequisites", () => {
    const migration = normalized(forwardPath);

    expect(existsSync(forwardPath)).toBe(true);
    expect(migration).toMatch(/^begin;/);
    expect(migration).toMatch(/commit;$/);
    expect(migration).toContain(
      "lock table public.auth_identities in share row exclusive mode;",
    );
    expect(migration.indexOf("lock table public.auth_identities")).toBeLessThan(
      migration.indexOf("lock table public.profiles"),
    );
    expect(migration).toContain(
      "lock table public.profiles in share row exclusive mode;",
    );
    expect(migration).toContain("profiles_without_auth_identities");
    expect(migration).toContain("auth_identity_emails_not_lowercase");
    expect(migration).toContain("duplicate_auth_identity_emails");
    expect(migration).toContain("competing_profile_id_foreign_keys");
    expect(migration).toContain("profiles_id_fkey_definition_unexpected");
    expect(migration).toContain("c.conkey");
    expect(migration).toContain("c.confkey");
    expect(migration).toContain("c.confdeltype");
    expect(migration).toContain("c.convalidated");
    expect(migration).toContain("to_regclass('auth.users')");
    expect(migration).toContain("profiles_id_fkey_target_unexpected_before_cutover");
  });

  it("changes only profiles_id_fkey and verifies the domestic target", () => {
    const migration = normalized(forwardPath);

    expect(migration).toContain(
      "alter table public.profiles drop constraint profiles_id_fkey;",
    );
    expect(migration).toContain(
      "foreign key (id) references public.auth_identities(id) on delete cascade",
    );
    expect(migration).toContain(
      "profiles_id_fkey_target_unexpected_after_cutover",
    );
    expect(migration).not.toMatch(/alter\s+table\s+public\.(?!profiles\b)/);
    expectNoDestructiveDeletes(migration);
  });

  it("keeps rollback transactional, conservative, and data preserving", () => {
    const rollback = normalized(rollbackPath);

    expect(existsSync(rollbackPath)).toBe(true);
    expect(rollback).toMatch(/^begin;/);
    expect(rollback).toMatch(/commit;$/);
    expect(rollback).toContain(
      "lock table auth.users in share row exclusive mode;",
    );
    expect(rollback).toContain(
      "lock table public.auth_identities in share row exclusive mode;",
    );
    expect(rollback).toContain(
      "lock table public.profiles in share row exclusive mode;",
    );
    expect(rollback.indexOf("lock table auth.users")).toBeLessThan(
      rollback.indexOf("lock table public.auth_identities"),
    );
    expect(rollback.indexOf("lock table public.auth_identities")).toBeLessThan(
      rollback.indexOf("lock table public.profiles"),
    );
    expect(rollback).toContain("profiles_without_auth_users");
    expect(rollback).toContain("domestic_identities_without_auth_users");
    expect(rollback).toContain(
      "profiles_id_fkey_target_unexpected_before_rollback",
    );
    expect(rollback).toContain("competing_profile_id_foreign_keys");
    expect(rollback).toContain("profiles_id_fkey_definition_unexpected");
    expect(rollback).toContain(
      "foreign key (id) references auth.users(id) on delete cascade",
    );
    expect(rollback).toContain(
      "profiles_id_fkey_target_unexpected_after_rollback",
    );
    expectNoDestructiveDeletes(rollback);
  });
});

describe("domestic Auth production cutover checklist", () => {
  it("queries every deployed Actor RPC by its exact name", () => {
    const checklist = normalized(checklistPath);
    const expectedActorFunctions = [
      "apply_for_developer_as_actor",
      "submit_developer_application_as_actor",
      "create_quote_as_actor",
      "select_quote_for_order_as_actor",
      "create_product_for_review_as_actor",
      "purchase_product_as_actor",
      "submit_order_delivery_as_actor",
      "accept_order_delivery_as_actor",
      "reject_order_delivery_as_actor",
      "open_order_dispute_as_actor",
      "complete_accepted_order_without_settlement_as_actor",
      "create_order_review_as_actor",
    ];

    for (const name of expectedActorFunctions) {
      expect(checklist, name).toContain(`'${name}'`);
    }
    expect(checklist).not.toContain("'create_demand_as_actor'");
    expect(checklist).not.toContain("'select_quote_as_actor'");
    expect(checklist).not.toContain("'register_product_purchase_as_actor'");
    expect(checklist).toContain("必须返回 12 行");
  });

  it("detects inherited client table access and all Auth-table RLS policies", () => {
    const checklist = normalized(checklistPath);

    expect(checklist).toContain("has_table_privilege('anon'");
    expect(checklist).toContain("has_table_privilege('authenticated'");
    expect(checklist).toContain("from pg_catalog.pg_policy");
    expect(checklist).toContain("rls_policy_count");
    expect(checklist).toContain("anon_table_access=false");
    expect(checklist).toContain("authenticated_table_access=false");
    expect(checklist).toContain("rls_policy_count=0");
  });
});
