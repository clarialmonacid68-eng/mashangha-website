import { describe, expect, it, vi } from "vitest";

import { SupabaseOrderRepository } from "@/lib/domain/orders/repositories/supabase-queries";

describe("SupabaseOrderRepository", () => {
  it("reads the frozen flag and rejects messages for frozen orders", async () => {
    let selectedColumns = "";
    const maybeSingle = vi.fn(async () => ({
      data: selectedColumns.includes("is_frozen")
        ? {
            customer_id: "customer-1",
            developer_id: "developer-1",
            is_frozen: true,
          }
        : {
            customer_id: "customer-1",
            developer_id: "developer-1",
          },
      error: null,
    }));
    const query = {
      eq: vi.fn(() => query),
      maybeSingle,
      or: vi.fn(() => query),
      select: vi.fn((columns: string) => {
        selectedColumns = columns;
        return query;
      }),
    };
    const from = vi.fn(() => query);
    const repository = new SupabaseOrderRepository({ from } as never);

    await expect(
      repository.createMessage("customer-1", "order-1", { body: "hello" }),
    ).rejects.toThrow("无权访问该订单");
    expect(selectedColumns).toContain("is_frozen");
    expect(from).toHaveBeenCalledTimes(1);
  });
});
