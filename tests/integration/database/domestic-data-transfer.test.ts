import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

const connectionString = process.env.DOMESTIC_DATA_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;

function assertSafeTarget(value: string | undefined) {
  if (!value) return;
  const target = new URL(value);
  if (
    !new Set(["postgres:", "postgresql:"]).has(target.protocol) ||
    !new Set(["127.0.0.1", "::1", "localhost"]).has(target.hostname) ||
    target.search !== "" ||
    target.pathname !== "/mshcode_domestic_target_test"
  ) {
    throw new Error("refusing_unsafe_domestic_data_test_database_url");
  }
}

assertSafeTarget(connectionString);

const pool = connectionString
  ? new Pool({ connectionString, max: 2, ssl: false })
  : undefined;

integrationDescribe("domestic data transfer", () => {
  afterAll(async () => {
    await pool?.end();
  });

  it("preserves the synthetic fixture row counts and excluded-table boundary", async () => {
    const expectedCounts: Record<string, string> = {
      audit_logs: "1",
      auth_email_tokens: "0",
      auth_identities: "2",
      auth_sessions: "0",
      deliveries: "1",
      demand_attachments: "1",
      demands: "1",
      developer_profiles: "1",
      dispute_evidence: "1",
      disputes: "1",
      notifications: "1",
      order_attachments: "1",
      order_messages: "1",
      order_status_history: "1",
      orders: "1",
      payments: "1",
      product_purchases: "1",
      product_secrets: "1",
      products: "1",
      profiles: "2",
      profit_shares: "1",
      quotes: "1",
      refunds: "1",
      reviews: "1",
      supplement_orders: "0",
      user_roles: "2",
    };

    for (const [table, expected] of Object.entries(expectedCounts)) {
      const result = await pool!.query<{ count: string }>(
        `select count(*)::text as count from public."${table}"`,
      );
      expect(result.rows[0]?.count, table).toBe(expected);
    }
  });

  it("preserves bigint and JSONB values without JavaScript numeric coercion", async () => {
    const history = await pool!.query<{
      id: string;
      metadata: { source: string };
    }>(`
      select history.id::text as id, audit.metadata
      from public.order_status_history as history
      cross join public.audit_logs as audit
    `);

    expect(history.rows).toEqual([
      {
        id: "9007199254740993",
        metadata: { source: "synthetic-rehearsal" },
      },
    ]);
  });
});
