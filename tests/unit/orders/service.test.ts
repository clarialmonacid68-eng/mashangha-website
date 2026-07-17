import { describe, expect, it, vi } from "vitest";

import { completeAcceptedOrderWithoutPlatformSettlement } from "@/lib/domain/orders/service";

vi.mock("@/lib/notifications/repository", () => ({
  createServiceInAppNotification: vi.fn(),
}));

vi.mock("@/lib/observability/logger", () => ({
  logBusinessEvent: vi.fn(),
}));

type QueryResponse = {
  data: Record<string, unknown> | null;
  error: { message: string } | null;
};

class FakeOrderService {
  readonly calls: Array<{ method: string; value: unknown }> = [];

  constructor(private readonly singleResults: QueryResponse[]) {}

  from(table: string) {
    this.calls.push({ method: "from", value: table });
    return new FakeQueryBuilder(this, table);
  }

  nextSingle() {
    return this.singleResults.shift() ?? { data: null, error: null };
  }
}

class FakeQueryBuilder {
  constructor(
    private readonly service: FakeOrderService,
    private readonly table: string,
  ) {}

  select(columns?: string) {
    this.service.calls.push({
      method: "select",
      value: { columns: columns ?? null, table: this.table },
    });
    return this;
  }

  eq(column: string, value: unknown) {
    this.service.calls.push({
      method: "eq",
      value: { column, table: this.table, value },
    });
    return this;
  }

  update(value: Record<string, unknown>) {
    this.service.calls.push({
      method: "update",
      value: { table: this.table, value },
    });
    return this;
  }

  insert(value: Record<string, unknown>) {
    this.service.calls.push({
      method: "insert",
      value: { table: this.table, value },
    });
    return Promise.resolve({ error: null });
  }

  single() {
    this.service.calls.push({ method: "single", value: this.table });
    return Promise.resolve(this.service.nextSingle());
  }

  maybeSingle() {
    this.service.calls.push({ method: "maybeSingle", value: this.table });
    return Promise.resolve(this.service.nextSingle());
  }
}

describe("order completion without platform settlement", () => {
  it("marks an accepted order as completed without requiring a payment record", async () => {
    const service = new FakeOrderService([
      {
        data: { is_frozen: false },
        error: null,
      },
      {
        data: {
          customer_id: "customer-1",
          developer_id: "developer-1",
          id: "order-1",
          status: "accepted",
        },
        error: null,
      },
      {
        data: {
          completed_at: "2026-07-05T00:00:00.000Z",
          id: "order-1",
          status: "completed",
        },
        error: null,
      },
    ]);

    await expect(
      completeAcceptedOrderWithoutPlatformSettlement(
        service as never,
        "order-1",
      ),
    ).resolves.toMatchObject({ id: "order-1", status: "completed" });

    expect(service.calls).toContainEqual({
      method: "update",
      value: {
        table: "orders",
        value: expect.objectContaining({ status: "completed" }),
      },
    });
    expect(service.calls).toContainEqual({
      method: "insert",
      value: {
        table: "order_status_history",
        value: expect.objectContaining({
          from_status: "accepted",
          order_id: "order-1",
          reason: "completed without platform settlement",
          to_status: "completed",
        }),
      },
    });
  });

  it("rejects orders that have not been accepted", async () => {
    const service = new FakeOrderService([
      {
        data: { is_frozen: false },
        error: null,
      },
      {
        data: {
          customer_id: "customer-1",
          developer_id: "developer-1",
          id: "order-1",
          status: "in_progress",
        },
        error: null,
      },
    ]);

    await expect(
      completeAcceptedOrderWithoutPlatformSettlement(
        service as never,
        "order-1",
      ),
    ).rejects.toThrow("只有已验收订单可以确认完成");

    expect(service.calls).not.toContainEqual(
      expect.objectContaining({ method: "update" }),
    );
  });
});
