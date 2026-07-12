import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

const connectionString = process.env.DOMESTIC_SCHEMA_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;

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

const authFunctions = [
  "public.create_domestic_identity_with_customer_role(uuid,text,text,text,text,timestamp with time zone)",
  "public.create_domestic_session(uuid,text,timestamp with time zone,text)",
  "public.replace_auth_email_token(uuid,text,text,timestamp with time zone)",
  "public.reset_domestic_password(text,text)",
  "public.revoke_auth_session(text)",
  "public.verify_domestic_email_token(text)",
];

function assertSafeTarget(value: string | undefined) {
  if (!value) return;

  const target = new URL(value);
  if (
    !new Set(["postgres:", "postgresql:"]).has(target.protocol) ||
    !new Set(["127.0.0.1", "::1", "localhost"]).has(target.hostname) ||
    target.search !== "" ||
    target.pathname !== "/mshcode_domestic_schema_test"
  ) {
    throw new Error("refusing_unsafe_domestic_schema_test_database_url");
  }
}

assertSafeTarget(connectionString);

const pool = connectionString
  ? new Pool({ connectionString, max: 4, ssl: false })
  : undefined;

integrationDescribe("domestic PostgreSQL schema", () => {
  afterAll(async () => {
    await pool?.end();
  });

  it("contains the exact target tables and domestic profile identity foreign key", async () => {
    const tables = await pool?.query<{ tablename: string }>(`
      select tablename
      from pg_catalog.pg_tables
      where schemaname = 'public'
        and tablename <> 'domestic_schema_migrations'
      order by tablename
    `);
    const profileForeignKey = await pool?.query<{
      definition: string;
      delete_action: string;
      target: string;
      validated: boolean;
    }>(`
      select
        pg_catalog.pg_get_constraintdef(constraint_row.oid) as definition,
        constraint_row.confdeltype as delete_action,
        constraint_row.confrelid::regclass::text as target,
        constraint_row.convalidated as validated
      from pg_catalog.pg_constraint constraint_row
      where constraint_row.conrelid = 'public.profiles'::regclass
        and constraint_row.conname = 'profiles_id_fkey'
    `);

    expect(tables?.rows.map(({ tablename }) => tablename)).toEqual(expectedTables);
    expect(profileForeignKey?.rows).toEqual([
      {
        definition:
          "FOREIGN KEY (id) REFERENCES auth_identities(id) ON DELETE CASCADE",
        delete_action: "c",
        target: "auth_identities",
        validated: true,
      },
    ]);
  });

  it("contains no Supabase identity function or public RLS policy", async () => {
    const policies = await pool?.query<{ count: string }>(`
      select count(*)::text as count
      from pg_catalog.pg_policy policy_row
      join pg_catalog.pg_class relation on relation.oid = policy_row.polrelid
      join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
      where namespace.nspname = 'public'
    `);
    const rowSecurityTables = await pool?.query<{ count: string }>(`
      select count(*)::text as count
      from pg_catalog.pg_class relation
      join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
      where namespace.nspname = 'public'
        and relation.relkind in ('r', 'p')
        and relation.relrowsecurity
    `);
    const forbiddenFunctions = await pool?.query<{ count: string }>(`
      select count(*)::text as count
      from pg_catalog.pg_proc procedure_row
      join pg_catalog.pg_namespace namespace on namespace.oid = procedure_row.pronamespace
      where namespace.nspname = 'public'
        and procedure_row.prokind = 'f'
        and pg_catalog.pg_get_functiondef(procedure_row.oid)
          ~ 'auth\\.(uid|users)|storage\\.'
    `);

    expect(policies?.rows[0]?.count).toBe("0");
    expect(rowSecurityTables?.rows[0]?.count).toBe("0");
    expect(forbiddenFunctions?.rows[0]?.count).toBe("0");
  });

  it("limits the application role to runtime data and reviewed Auth functions", async () => {
    const schemaPrivileges = await pool?.query<{
      can_create: boolean;
      can_use: boolean;
    }>(`
      select
        pg_catalog.has_schema_privilege('mshcode_app', 'public', 'CREATE') as can_create,
        pg_catalog.has_schema_privilege('mshcode_app', 'public', 'USAGE') as can_use
    `);
    const databasePrivileges = await pool?.query<{
      app_can_create: boolean;
      migrator_can_create: boolean;
    }>(`
      select
        pg_catalog.has_database_privilege(
          'mshcode_app', current_database(), 'CREATE'
        ) as app_can_create,
        pg_catalog.has_database_privilege(
          'mshcode_migrator', current_database(), 'CREATE'
        ) as migrator_can_create
    `);
    const tablePrivileges = await pool?.query<{
      can_delete: boolean;
      can_insert: boolean;
      can_select: boolean;
      can_update: boolean;
      ledger_access: boolean;
    }>(`
      select
        pg_catalog.has_table_privilege('mshcode_app', 'public.profiles', 'SELECT') as can_select,
        pg_catalog.has_table_privilege('mshcode_app', 'public.profiles', 'INSERT') as can_insert,
        pg_catalog.has_table_privilege('mshcode_app', 'public.profiles', 'UPDATE') as can_update,
        pg_catalog.has_table_privilege('mshcode_app', 'public.profiles', 'DELETE') as can_delete,
        (
          pg_catalog.has_table_privilege(
            'mshcode_app', 'public.domestic_schema_migrations', 'SELECT'
          )
          or pg_catalog.has_table_privilege(
            'mshcode_app', 'public.domestic_schema_migrations', 'INSERT'
          )
          or pg_catalog.has_table_privilege(
            'mshcode_app', 'public.domestic_schema_migrations', 'UPDATE'
          )
          or pg_catalog.has_table_privilege(
            'mshcode_app', 'public.domestic_schema_migrations', 'DELETE'
          )
        ) as ledger_access
    `);
    const roleFlags = await pool?.query<{
      rolbypassrls: boolean;
      rolcanlogin: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolreplication: boolean;
      rolsuper: boolean;
    }>(`
      select rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
      from pg_catalog.pg_roles
      where rolname = 'mshcode_app'
    `);

    expect(schemaPrivileges?.rows[0]).toEqual({ can_create: false, can_use: true });
    expect(databasePrivileges?.rows[0]).toEqual({
      app_can_create: false,
      migrator_can_create: true,
    });
    expect(tablePrivileges?.rows[0]).toEqual({
      can_delete: true,
      can_insert: true,
      can_select: true,
      can_update: true,
      ledger_access: false,
    });
    expect(roleFlags?.rows[0]).toEqual({
      rolbypassrls: false,
      rolcanlogin: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolreplication: false,
      rolsuper: false,
    });

    for (const signature of authFunctions) {
      const privilege = await pool?.query<{ allowed: boolean }>(
        "select pg_catalog.has_function_privilege('mshcode_app', $1, 'EXECUTE') as allowed",
        [signature],
      );
      expect(privilege?.rows[0]?.allowed, signature).toBe(true);
    }

    for (const signature of [
      "public.set_updated_at()",
      "public.domestic_schema_migrations_append_only()",
    ]) {
      const privilege = await pool?.query<{ allowed: boolean }>(
        "select pg_catalog.has_function_privilege('mshcode_app', $1, 'EXECUTE') as allowed",
        [signature],
      );
      expect(privilege?.rows[0]?.allowed, signature).toBe(false);
    }
  });

  it.each(["update", "delete"])(
    "rejects %s against historical migration records",
    async (operation) => {
      const client = await pool!.connect();
      try {
        await client.query("begin");
        await client.query("set local role mshcode_migrator");
        const statement =
          operation === "update"
            ? "update public.domestic_schema_migrations set filename = filename"
            : "delete from public.domestic_schema_migrations";
        await expect(client.query(statement)).rejects.toThrow(
          /domestic_migration_ledger_append_only/,
        );
      } finally {
        await client.query("rollback").catch(() => undefined);
        client.release();
      }
    },
  );
});
