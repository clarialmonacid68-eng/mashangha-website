import { describe, expect, it, vi } from "vitest";

import { SupabaseDisputeRepository } from "@/lib/domain/disputes/repositories/supabase";
import { SupabaseFinancialRepository } from "@/lib/domain/finance/repositories/supabase";
import { openOrderDispute } from "@/lib/domain/disputes/service";
import {
  acceptOrderDelivery,
  createOrderReview,
  rejectOrderDelivery,
  submitOrderDelivery,
} from "@/lib/domain/orders/service";
import { completeAcceptedOrderWithoutPlatformSettlementForCustomer } from "@/lib/domain/orders/completion";

describe("domestic order write services", () => {
  it("passes the explicit actor to transactional order RPCs", async () => {
    const query = {
      eq: vi.fn(),
      select: vi.fn(),
      single: vi.fn().mockResolvedValue({
        data: { customer_id: "customer-1" },
        error: null,
      }),
    };
    query.eq.mockReturnValue(query);
    query.select.mockReturnValue(query);
    const service = {
      from: vi.fn().mockReturnValue(query),
      rpc: vi.fn().mockResolvedValue({
        data: {
          customer_id: "customer-1",
          developer_id: "developer-1",
          id: "order-1",
        },
        error: null,
      }),
    };

    await submitOrderDelivery(service as never, "developer-1", "order-1", {
      deliveryUrl: "https://example.com/release",
      notes: "Production delivery notes",
    });
    await acceptOrderDelivery(service as never, "customer-1", "order-1");
    await rejectOrderDelivery(
      service as never,
      "customer-1",
      "order-1",
      "Please include deployment documentation",
    );
    await openOrderDispute("customer-1", "order-1", {
      reason: "The delivered scope does not match the accepted proposal.",
      requestedResolution: "continue",
    }, new SupabaseDisputeRepository(service as never));
    await completeAcceptedOrderWithoutPlatformSettlementForCustomer(
      "customer-1",
      "order-1",
      new SupabaseFinancialRepository(service as never),
    );
    await createOrderReview(service as never, "developer-1", "order-1", {
      body: "Clear requirements and prompt feedback.",
      rating: 5,
    });

    expect(service.rpc).toHaveBeenNthCalledWith(
      1,
      "submit_order_delivery_as_actor",
      expect.objectContaining({ target_actor_id: "developer-1" }),
    );
    expect(service.rpc).toHaveBeenNthCalledWith(
      2,
      "accept_order_delivery_as_actor",
      expect.objectContaining({ target_actor_id: "customer-1" }),
    );
    expect(service.rpc).toHaveBeenNthCalledWith(
      3,
      "reject_order_delivery_as_actor",
      expect.objectContaining({ target_actor_id: "customer-1" }),
    );
    expect(service.rpc).toHaveBeenNthCalledWith(
      4,
      "open_order_dispute_as_actor",
      expect.objectContaining({ target_actor_id: "customer-1" }),
    );
    expect(service.rpc).toHaveBeenNthCalledWith(
      5,
      "complete_accepted_order_without_settlement_as_actor",
      expect.objectContaining({ target_actor_id: "customer-1" }),
    );
    expect(service.rpc).toHaveBeenNthCalledWith(
      6,
      "create_order_review_as_actor",
      expect.objectContaining({ target_actor_id: "developer-1" }),
    );
  });
});
