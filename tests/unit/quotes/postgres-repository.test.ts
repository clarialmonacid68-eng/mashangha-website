import { beforeEach, describe, expect, it, vi } from "vitest";

import { PostgresQuoteRepository } from "@/lib/domain/quotes/repositories/postgres";

const quoteInput = {
  amountCents: 120000, deliveryDays: 10,
  expiresAt: "2026-08-01T00:00:00.000Z",
  proposal: "A detailed proposal for PostgreSQL quote testing.",
};

function database() {
  const query = vi.fn(async (...[sql]: [string, unknown[]?]) => {
    if (sql.includes("developer_profiles")) return { rows: [{ id: "developer-1" }], rowCount: 1 };
    if (sql.includes("select demand_id")) return { rows: [{ demand_id: "demand-1" }], rowCount: 1 };
    if (sql.includes("from public.demands") && sql.includes("for update")) return { rows: [{ id: "demand-1", customer_id: "customer-1", status: "published", is_suspended: false }], rowCount: 1 };
    if (sql.includes("from public.quotes") && sql.includes("for update")) return { rows: [{ id: "quote-1", demand_id: "demand-1", developer_id: "developer-1", amount_cents: "120000", status: "active", expires_at: "2099-01-01T00:00:00Z" }], rowCount: 1 };
    if (sql.includes("insert into public.quotes")) return { rows: [{ id: "quote-1" }], rowCount: 1 };
    if (sql.includes("insert into public.orders")) return { rows: [{ id: "order-1", status: "in_progress" }], rowCount: 1 };
    if (sql.includes("from public.profiles")) return { rows: [{ id: "customer-1" }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  const client = { query, release: vi.fn() };
  return { connect: vi.fn(async () => client), query, client };
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("PostgresQuoteRepository", () => {
  it("locks an open demand after verifying an approved developer", async () => {
    const db = database();
    const repository = new PostgresQuoteRepository(db as never);
    await repository.create("developer-1", "demand-1", quoteInput);
    const calls = db.client.query.mock.calls;
    expect(calls.map(([sql]) => sql.trim())).toEqual([
      "BEGIN",
      expect.stringContaining("developer_profiles"),
      expect.stringContaining("from public.demands"),
      expect.stringContaining("insert into public.quotes"),
      "COMMIT",
    ]);
    expect(calls[3]?.[0]).not.toContain(quoteInput.proposal);
    expect(calls[3]?.[1]).toContain(quoteInput.proposal);
  });

  it("selects one quote and rejects siblings in one ordered transaction", async () => {
    const db = database();
    const repository = new PostgresQuoteRepository(db as never);
    await repository.selectForOrder("customer-1", "quote-1");
    const sql = db.client.query.mock.calls.map(([value]) => value.trim());
    expect(sql).toEqual([
      "BEGIN",
      expect.stringContaining("from public.profiles"),
      expect.stringContaining("select demand_id"),
      expect.stringContaining("from public.demands"),
      expect.stringContaining("from public.quotes"),
      expect.stringContaining("set status='selected'"),
      expect.stringContaining("set status='rejected'"),
      expect.stringContaining("insert into public.orders"),
      expect.stringContaining("set status='matched'"),
      "COMMIT",
    ]);
  });

  it("rolls back when a customer selects another owner's quote", async () => {
    const db = database();
    db.query.mockImplementation(async (...[sql]: [string, unknown[]?]) => {
      if (sql.includes("from public.profiles")) return { rows: [{ id: "customer-2" }], rowCount: 1 };
      if (sql.includes("select demand_id")) return { rows: [{ demand_id: "demand-1" }], rowCount: 1 };
      if (sql.includes("from public.demands")) return { rows: [{ id: "demand-1", customer_id: "customer-1", status: "published", is_suspended: false }], rowCount: 1 };
      if (sql.includes("from public.quotes")) return { rows: [{ id: "quote-1", status: "active" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const repository = new PostgresQuoteRepository(db as never);
    await expect(repository.selectForOrder("customer-2", "quote-1")).rejects.toThrow("quote_selection_forbidden");
    expect(db.client.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });
});
