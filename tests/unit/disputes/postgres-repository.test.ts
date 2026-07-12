import { beforeEach, describe, expect, it, vi } from "vitest";

import { PostgresDisputeRepository } from "@/lib/domain/disputes/repositories/postgres";

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("PostgresDisputeRepository reads", () => {
  it("enforces participant and active-admin predicates inside SQL", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      void sql;
      void values;
      return { rows: [], rowCount: 0 };
    });
    const repository = new PostgresDisputeRepository({ query } as never);

    await repository.getParticipantDetail("actor-1", "dispute-1");
    await repository.listParticipantEvidence("actor-1", "dispute-1");
    await repository.listAdminDisputes("admin-1");

    const detailSql = query.mock.calls[0]?.[0] as string;
    const evidenceSql = query.mock.calls[1]?.[0] as string;
    const adminSql = query.mock.calls[2]?.[0] as string;
    expect(detailSql).toContain("join public.orders participant");
    expect(detailSql).toContain("participant.customer_id=$1 or participant.developer_id=$1");
    expect(evidenceSql).toContain("join public.disputes dispute");
    expect(evidenceSql).toContain("join public.orders participant");
    expect(evidenceSql).toContain("participant.customer_id=$1 or participant.developer_id=$1");
    expect(adminSql).toContain("join public.user_roles admin_role");
    expect(adminSql).toContain("admin_role.role='admin'");
    expect(adminSql).toContain("not admin_profile.is_suspended");
  });
});

describe("PostgresDisputeRepository transactions", () => {
  it("opens a dispute with a locked order and atomic history", async () => {
    const calls: string[] = [];
    const query = vi.fn(async (sql: string) => {
      calls.push(sql);
      if (sql.includes("from public.profiles")) return { rows: [{ id: "customer-1" }], rowCount: 1 };
      if (sql.includes("from public.orders") && sql.includes("for update")) {
        return { rows: [{
          customer_id: "customer-1",
          developer_id: "developer-1",
          id: "order-1",
          is_frozen: false,
          status: "delivered",
        }], rowCount: 1 };
      }
      if (sql.includes("insert into public.disputes")) {
        return { rows: [{ id: "dispute-1", order_id: "order-1", status: "open" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const repository = new PostgresDisputeRepository({
      connect: vi.fn(async () => ({ query, release: vi.fn() })),
      query,
    } as never);

    await repository.open("customer-1", "order-1", {
      reason: "Detailed dispute reason",
      requestedResolution: "refund",
    });

    expect(calls[0]).toBe("BEGIN");
    expect(calls.findIndex((sql) => sql.includes("for update"))).toBeLessThan(
      calls.findIndex((sql) => sql.includes("insert into public.disputes")),
    );
    expect(calls.findIndex((sql) => sql.includes("insert into public.disputes"))).toBeLessThan(
      calls.findIndex((sql) => sql.includes("update public.orders")),
    );
    expect(calls.findIndex((sql) => sql.includes("update public.orders"))).toBeLessThan(
      calls.findIndex((sql) => sql.includes("insert into public.order_status_history")),
    );
    expect(calls.at(-1)).toBe("COMMIT");
  });

  it.each([
    ["continue", "resolved_continue", "in_progress"],
    ["accept", "resolved_accept", "accepted"],
    ["refund", "resolved_refund", "refund_review"],
  ] as const)("maps %s rulings and writes history plus audit", async (decision, disputeStatus, orderStatus) => {
    const calls: Array<{ sql: string; values?: unknown[] }> = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("join public.user_roles")) return { rows: [{ id: "admin-1" }], rowCount: 1 };
      if (sql.includes("from public.disputes") && sql.includes("for update")) {
        return { rows: [{ id: "dispute-1", order_id: "order-1", status: "open" }], rowCount: 1 };
      }
      if (sql.includes("from public.orders") && sql.includes("for update")) {
        return { rows: [{ customer_id: "customer-1", developer_id: "developer-1", id: "order-1", status: "disputed" }], rowCount: 1 };
      }
      if (sql.includes("update public.orders")) {
        return { rows: [{ customer_id: "customer-1", developer_id: "developer-1", id: "order-1", status: orderStatus }], rowCount: 1 };
      }
      if (sql.includes("update public.disputes")) {
        return { rows: [{ id: "dispute-1", order_id: "order-1", status: disputeStatus }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const repository = new PostgresDisputeRepository({
      connect: vi.fn(async () => ({ query, release: vi.fn() })),
      query,
    } as never);

    await repository.resolve("admin-1", "dispute-1", decision, "Detailed ruling notes");

    expect(calls.some(({ sql, values }) => sql.includes("update public.orders") && values?.includes(orderStatus))).toBe(true);
    expect(calls.some(({ sql, values }) => sql.includes("update public.disputes") && values?.includes(disputeStatus))).toBe(true);
    expect(calls.some(({ sql }) => sql.includes("insert into public.order_status_history"))).toBe(true);
    expect(calls.some(({ sql }) => sql.includes("insert into public.audit_logs"))).toBe(true);
    expect(calls.at(-1)?.sql).toBe("COMMIT");
  });
});
