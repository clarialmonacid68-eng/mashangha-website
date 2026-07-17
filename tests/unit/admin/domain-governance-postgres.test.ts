import { beforeEach, describe, expect, it, vi } from "vitest";

import { PostgresDemandRepository } from "@/lib/domain/demands/repositories/postgres";
import { PostgresDeveloperRepository } from "@/lib/domain/developers/repositories/postgres";
import { PostgresOrderRepository } from "@/lib/domain/orders/repositories/postgres";

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

function database(query: ReturnType<typeof vi.fn>) {
  return {
    connect: vi.fn(async () => ({ query, release: vi.fn() })),
    query,
  };
}

function calls(query: ReturnType<typeof vi.fn>) {
  return query.mock.calls.map(([sql, values]) => ({
    sql: String(sql),
    values,
  }));
}

describe("domain-owned PostgreSQL admin governance", () => {
  it("uses explicit bounded domain lists after administrator verification", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      void values;
      if (sql.includes("admin_profile")) {
        return { rowCount: 1, rows: [{ id: "admin-1" }] };
      }
      return { rowCount: 0, rows: [] };
    });
    const db = database(query);

    await new PostgresDemandRepository(db as never).listAdmin("admin-1");
    await new PostgresDeveloperRepository(db as never).listAdmin("admin-1");
    await new PostgresOrderRepository(db as never).listAdmin("admin-1");

    const statements = calls(query);
    expect(
      statements.filter(({ sql }) => sql.includes("admin_profile")),
    ).toHaveLength(3);
    for (const { sql } of statements.filter(
      ({ sql }) =>
        sql.includes("from public.demands") ||
        sql.includes("from public.developer_profiles") ||
        sql.includes("from public.orders"),
    )) {
      expect(sql).not.toMatch(/select\s+\*/i);
      expect(sql).toContain("limit 50");
    }
  });

  it("reviews a pending demand and audits it atomically", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      void values;
      if (sql.includes("admin_profile")) {
        return { rowCount: 1, rows: [{ id: "admin-1" }] };
      }
      if (sql.includes("from public.demands") && sql.includes("for update")) {
        return {
          rowCount: 1,
          rows: [{ id: "demand-1", status: "pending_review" }],
        };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = new PostgresDemandRepository(database(query) as never);

    await repository.reviewAdmin(
      "admin-1",
      "demand-1",
      "approve",
      "verified scope",
    );

    const statements = calls(query);
    const lock = statements.findIndex(({ sql }) =>
      sql.includes("from public.demands") && sql.includes("for update"),
    );
    const update = statements.findIndex(({ sql }) =>
      sql.includes("update public.demands"),
    );
    const audit = statements.findIndex(({ sql }) =>
      sql.includes("insert into public.audit_logs"),
    );
    expect(statements[1]?.sql).toContain("for update of admin_profile");
    expect(lock).toBeGreaterThan(1);
    expect(update).toBeGreaterThan(lock);
    expect(audit).toBeGreaterThan(update);
    expect(statements[audit]?.values).toEqual([
      "admin-1",
      "demand.approve",
      "demand",
      "demand-1",
      JSON.stringify({ note: "verified scope" }),
    ]);
    expect(statements.at(-1)?.sql).toBe("COMMIT");
  });

  it("reviews a pending developer and audits it atomically", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      void values;
      if (sql.includes("admin_profile")) {
        return { rowCount: 1, rows: [{ id: "admin-1" }] };
      }
      if (
        sql.includes("from public.developer_profiles") &&
        sql.includes("for update")
      ) {
        return {
          rowCount: 1,
          rows: [{ review_status: "pending", user_id: "developer-1" }],
        };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = new PostgresDeveloperRepository(
      database(query) as never,
    );

    await repository.reviewAdmin(
      "admin-1",
      "developer-1",
      "reject",
      "incomplete portfolio",
    );

    const statements = calls(query);
    const lock = statements.findIndex(({ sql }) =>
      sql.includes("from public.developer_profiles") &&
      sql.includes("for update"),
    );
    const update = statements.findIndex(({ sql }) =>
      sql.includes("update public.developer_profiles"),
    );
    const audit = statements.findIndex(({ sql }) =>
      sql.includes("insert into public.audit_logs"),
    );
    expect(lock).toBeGreaterThan(1);
    expect(update).toBeGreaterThan(lock);
    expect(audit).toBeGreaterThan(update);
    expect(statements[audit]?.values).toEqual([
      "admin-1",
      "developer.reject",
      "developer_profile",
      "developer-1",
      JSON.stringify({ note: "incomplete portfolio" }),
    ]);
    expect(statements.at(-1)?.sql).toBe("COMMIT");
  });

  it("freezes an order and audits it atomically", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      void values;
      if (sql.includes("admin_profile")) {
        return { rowCount: 1, rows: [{ id: "admin-1" }] };
      }
      if (sql.includes("from public.orders") && sql.includes("for update")) {
        return { rowCount: 1, rows: [{ id: "order-1" }] };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = new PostgresOrderRepository(database(query) as never);

    await repository.setAdminFrozen(
      "admin-1",
      "order-1",
      true,
      "dispute investigation",
    );

    const statements = calls(query);
    const lock = statements.findIndex(({ sql }) =>
      sql.includes("from public.orders") && sql.includes("for update"),
    );
    const update = statements.findIndex(({ sql }) =>
      sql.includes("update public.orders"),
    );
    const audit = statements.findIndex(({ sql }) =>
      sql.includes("insert into public.audit_logs"),
    );
    expect(lock).toBeGreaterThan(1);
    expect(update).toBeGreaterThan(lock);
    expect(audit).toBeGreaterThan(update);
    expect(statements[audit]?.values).toEqual([
      "admin-1",
      "order.freeze",
      "order",
      "order-1",
      JSON.stringify({ note: "dispute investigation" }),
    ]);
    expect(statements.at(-1)?.sql).toBe("COMMIT");
  });
});
