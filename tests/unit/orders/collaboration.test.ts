import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notifications/repository", () => ({ createServiceInAppNotification: vi.fn(async () => undefined) }));

import type { OrderRepository } from "@/lib/domain/orders/repository";
import { acceptOrderDelivery, createOrderMessage, createOrderReview, rejectOrderDelivery, submitOrderDelivery } from "@/lib/domain/orders/collaboration";

function repository(): OrderRepository {
  return {
    acceptDelivery: vi.fn(async () => ({ customer_id: "customer-1", developer_id: "developer-1" }) as never),
    createMessage: vi.fn(async () => ({ message: { id: "message-1" }, recipientId: "developer-1" }) as never),
    createReview: vi.fn(async () => ({ id: "review-1" }) as never),
    getParticipantOrder: vi.fn(), getPaymentSummary: vi.fn(), getReviewByAuthor: vi.fn(),
    listAdmin: vi.fn(), listAttachments: vi.fn(), listDeliveries: vi.fn(), listMessages: vi.fn(), listParticipantOrders: vi.fn(),
    rejectDelivery: vi.fn(async () => ({ id: "order-1" }) as never),
    setAdminFrozen: vi.fn(),
    submitDelivery: vi.fn(async () => ({ customerId: "customer-1", delivery: { id: "delivery-1" } }) as never),
  };
}

describe("order collaboration services", () => {
  it("trims messages and delegates attachments", async () => {
    const repo = repository();
    await createOrderMessage("customer-1", "order-1", { body: "  hello developer  ", attachments: [] }, repo);
    expect(repo.createMessage).toHaveBeenCalledWith("customer-1", "order-1", { body: "hello developer", attachments: [] });
  });
  it("validates delivery, rejection and reviews before delegation", async () => {
    const repo = repository();
    await submitOrderDelivery("developer-1", "order-1", { deliveryUrl: "https://example.invalid/release", notes: " release notes " }, repo);
    await acceptOrderDelivery("customer-1", "order-1", repo);
    await rejectOrderDelivery("customer-1", "order-1", " needs fixes ", repo);
    await createOrderReview("customer-1", "order-1", { rating: 5, body: " good " }, repo);
    expect(repo.submitDelivery).toHaveBeenCalledWith("developer-1", "order-1", expect.objectContaining({ notes: "release notes" }));
    expect(repo.rejectDelivery).toHaveBeenCalledWith("customer-1", "order-1", "needs fixes");
    expect(repo.createReview).toHaveBeenCalledWith("customer-1", "order-1", expect.objectContaining({ rating: 5 }));
  });
});
