import { describe, expect, it, vi } from "vitest";

import type { OrderRepository } from "@/lib/domain/orders/repository";
import {
  getOrderForParticipant,
  listOrderAttachments,
  listOrderMessages,
  listParticipantOrders,
} from "@/lib/domain/orders/queries";

function repository(): OrderRepository {
  return {
    acceptDelivery: vi.fn(), createMessage: vi.fn(), createReview: vi.fn(),
    getParticipantOrder: vi.fn(async () => ({ id: "order-1" }) as never),
    getPaymentSummary: vi.fn(), getReviewByAuthor: vi.fn(),
    listAdmin: vi.fn(async () => []), listAttachments: vi.fn(async () => []), listDeliveries: vi.fn(async () => []),
    listMessages: vi.fn(async () => []), listParticipantOrders: vi.fn(async () => []),
    rejectDelivery: vi.fn(), setAdminFrozen: vi.fn(), submitDelivery: vi.fn(),
  };
}

describe("order repository queries", () => {
  it("delegates participant-scoped parent and child reads", async () => {
    const repo = repository();
    await listParticipantOrders("actor-1", repo);
    await getOrderForParticipant("actor-1", "order-1", repo);
    await listOrderMessages("actor-1", "order-1", repo);
    await listOrderAttachments("actor-1", "order-1", repo);
    expect(repo.listParticipantOrders).toHaveBeenCalledWith("actor-1");
    expect(repo.getParticipantOrder).toHaveBeenCalledWith("actor-1", "order-1");
    expect(repo.listMessages).toHaveBeenCalledWith("actor-1", "order-1");
    expect(repo.listAttachments).toHaveBeenCalledWith("actor-1", "order-1");
  });
});
