import { beforeEach, describe, expect, it, vi } from "vitest";

import { PostgresOrderRepository } from "@/lib/domain/orders/repositories/postgres";

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("PostgresOrderRepository reads", () => {
  it("scopes parent and every child query to the participant actor", async () => {
    const query = vi.fn(async (...args: [string, unknown[]?]) => {
      void args;
      return { rows: [], rowCount: 0 };
    });
    const repository = new PostgresOrderRepository({ query } as never);

    await repository.listParticipantOrders("actor-1");
    await repository.getParticipantOrder("actor-1", "order-1");
    await repository.listMessages("actor-1", "order-1");
    await repository.listAttachments("actor-1", "order-1");
    await repository.listDeliveries("actor-1", "order-1");
    await repository.getReviewByAuthor("actor-1", "order-1");

    for (const [sql, values] of query.mock.calls) {
      expect(sql).toContain("customer_id=$1 or participant.developer_id=$1");
      expect(values).toContain("actor-1");
    }
    expect(query.mock.calls[2]?.[0]).toContain("join public.orders participant");
    expect(query.mock.calls[3]?.[0]).toContain("join public.orders participant");
    expect(query.mock.calls[4]?.[0]).toContain("join public.orders participant");
  });

  it("uses a customer-scoped payment summary query", async () => {
    const query = vi.fn(async (...args: [string, unknown[]?]) => {
      void args;
      return { rows: [], rowCount: 0 };
    });
    const repository = new PostgresOrderRepository({ query } as never);
    await repository.getPaymentSummary("customer-1", "order-1");
    expect(query.mock.calls[0]?.[0]).toContain("customer_id=$1");
    expect(query.mock.calls[0]?.[1]).toEqual(["customer-1", "order-1"]);
  });
});
