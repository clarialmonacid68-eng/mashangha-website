import { beforeEach, describe, expect, it, vi } from "vitest";

import { PostgresFinancialRepository } from "@/lib/domain/finance/repositories/postgres";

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

describe("PostgresFinancialRepository", () => {
  it("completes an accepted customer order and history atomically", async () => {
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
          status: "accepted",
        }], rowCount: 1 };
      }
      if (sql.includes("update public.orders")) {
        return { rows: [{
          customer_id: "customer-1",
          developer_id: "developer-1",
          id: "order-1",
          status: "completed",
        }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const repository = new PostgresFinancialRepository(database(query) as never);

    await repository.completeAcceptedWithoutSettlement("customer-1", "order-1");

    expect(calls[0]).toBe("BEGIN");
    expect(calls.findIndex((sql) => sql.includes("for update"))).toBeLessThan(
      calls.findIndex((sql) => sql.includes("update public.orders")),
    );
    expect(calls.findIndex((sql) => sql.includes("update public.orders"))).toBeLessThan(
      calls.findIndex((sql) => sql.includes("insert into public.order_status_history")),
    );
    expect(calls.at(-1)).toBe("COMMIT");
  });

  it("prepares a historical full refund with share guard, history and audit", async () => {
    const calls: Array<{ sql: string; values?: unknown[] }> = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values });
      if (sql.includes("join public.user_roles")) return { rows: [{ id: "admin-1" }], rowCount: 1 };
      if (sql.includes("from public.orders") && sql.includes("for update")) {
        return { rows: [{ customer_id: "customer-1", developer_id: "developer-1", id: "order-1", status: "refund_review" }], rowCount: 1 };
      }
      if (sql.includes("from public.payments")) {
        return { rows: [{ amount_cents: "120000", id: "payment-1", provider_transaction_id: "mock-pay-1", status: "succeeded" }], rowCount: 1 };
      }
      if (sql.includes("from public.profit_shares")) return { rows: [], rowCount: 0 };
      if (sql.startsWith("select") && sql.includes("from public.refunds")) return { rows: [], rowCount: 0 };
      if (sql.includes("insert into public.refunds")) {
        return { rows: [{ id: "refund-1", platform_refund_no: "mock-refund-order-1", status: "processing" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    const repository = new PostgresFinancialRepository(database(query) as never);

    await expect(repository.prepareFullRefund(
      "admin-1",
      "order-1",
      "Approved historical refund",
    )).resolves.toEqual(expect.objectContaining({
      amountCents: 120000,
      kind: "call_provider",
      refundId: "refund-1",
    }));

    expect(calls.some(({ sql }) => sql.includes("from public.profit_shares") && sql.includes("for update"))).toBe(true);
    expect(calls.some(({ sql }) => sql.includes("insert into public.order_status_history"))).toBe(true);
    expect(calls.some(({ sql, values }) => sql.includes("insert into public.audit_logs") && values?.includes("refund.started"))).toBe(true);
    expect(calls.at(-1)?.sql).toBe("COMMIT");
  });

  it("blocks preparation after a succeeded profit share", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("join public.user_roles")) return { rows: [{ id: "admin-1" }], rowCount: 1 };
      if (sql.includes("from public.orders")) return { rows: [{ id: "order-1", status: "refund_review" }], rowCount: 1 };
      if (sql.includes("from public.payments")) return { rows: [{ amount_cents: "120000", id: "payment-1", provider_transaction_id: "mock-pay-1" }], rowCount: 1 };
      if (sql.includes("from public.profit_shares")) return { rows: [{ status: "succeeded" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    const repository = new PostgresFinancialRepository(database(query) as never);

    await expect(repository.prepareFullRefund(
      "admin-1",
      "order-1",
      "Approved historical refund",
    )).rejects.toThrow("financial_share_already_succeeded");
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });

  it.each([
    [true, "succeeded", "refunded", "refund.succeeded"],
    [false, "failed", "refund_review", "refund.failed"],
  ] as const)(
    "finalizes succeeded=%s with atomic refund, order, history and audit",
    async (succeeded, refundStatus, orderStatus, auditAction) => {
      const calls: Array<{ sql: string; values?: unknown[] }> = [];
      const query = vi.fn(async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values });
        if (sql.includes("join public.user_roles")) return { rows: [{ id: "admin-1" }], rowCount: 1 };
        if (sql.includes("from public.refunds") && sql.includes("for update")) {
          return { rows: [{ id: "refund-1", order_id: "order-1", reason: "Approved historical refund", status: "processing" }], rowCount: 1 };
        }
        if (sql.includes("from public.orders") && sql.includes("for update")) {
          return { rows: [{ customer_id: "customer-1", developer_id: "developer-1", id: "order-1", status: "refunding" }], rowCount: 1 };
        }
        if (sql.includes("update public.refunds")) return { rows: [{ id: "refund-1", status: refundStatus }], rowCount: 1 };
        if (sql.includes("update public.orders")) return { rows: [{ customer_id: "customer-1", developer_id: "developer-1", id: "order-1", status: orderStatus }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      });
      const repository = new PostgresFinancialRepository(database(query) as never);

      await repository.finalizeFullRefund("admin-1", "refund-1", {
        providerRefundId: "provider-refund-1",
        succeeded,
      });

      expect(calls.some(({ sql, values }) => sql.includes("update public.refunds") && values?.includes(refundStatus))).toBe(true);
      expect(calls.some(({ sql, values }) => sql.includes("update public.orders") && values?.includes(orderStatus))).toBe(true);
      expect(calls.some(({ sql }) => sql.includes("insert into public.order_status_history"))).toBe(true);
      expect(calls.some(({ sql, values }) => sql.includes("insert into public.audit_logs") && values?.includes(auditAction))).toBe(true);
      expect(calls.at(-1)?.sql).toBe("COMMIT");
    },
  );

  it("returns an already finalized matching outcome without duplicate writes", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("join public.user_roles")) return { rows: [{ id: "admin-1" }], rowCount: 1 };
      if (sql.includes("from public.refunds")) return { rows: [{ id: "refund-1", order_id: "order-1", status: "succeeded" }], rowCount: 1 };
      if (sql.includes("from public.orders")) return { rows: [{ customer_id: "customer-1", developer_id: "developer-1", id: "order-1", status: "refunded" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    const repository = new PostgresFinancialRepository(database(query) as never);

    await expect(repository.finalizeFullRefund("admin-1", "refund-1", {
      providerRefundId: "provider-refund-1",
      succeeded: true,
    })).resolves.toEqual(expect.objectContaining({
      orderStatus: "refunded",
      refundStatus: "succeeded",
    }));
    expect(query.mock.calls.some(([sql]) => String(sql).includes("update public.refunds"))).toBe(false);
  });
});
