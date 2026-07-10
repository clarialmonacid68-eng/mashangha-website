import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import OrderDetailPage from "@/app/(workspace)/workspace/orders/[id]/page";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`redirect:${path}`);
  }),
}));

vi.mock("@/components/workspace/order-file-upload", () => ({
  OrderFileUpload: () => <div data-testid="order-file-upload" />,
}));

vi.mock("@/lib/auth/actor", () => ({
  requireRequestActor: vi.fn(async () => ({ id: "customer-1" })),
}));

vi.mock("@/lib/auth/server", () => ({
  createServiceClient: vi.fn(() => ({})),
}));

vi.mock("@/lib/domain/orders/queries", () => ({
  getOrderForParticipant: vi.fn(async () => ({
    amount_cents: 500000,
    created_at: "2026-07-05T00:00:00.000Z",
    customer_id: "customer-1",
    developer_id: "developer-1",
    id: "order-1",
    status: "completed",
  })),
  getOrderReviewByAuthor: vi.fn(async () => ({
    body: "交付很顺畅",
    id: "review-1",
    rating: 5,
  })),
  listOrderAttachments: vi.fn(async () => []),
  listOrderDeliveries: vi.fn(async () => [
    {
      created_at: "2026-07-05T00:00:00.000Z",
      delivery_url: "https://www.mshcode.com/rules/service",
      id: "delivery-1",
      is_current: true,
      notes: "生产烟测正式交付，包含演示链接和部署说明。",
      version: 1,
    },
  ]),
  listOrderMessages: vi.fn(async () => []),
}));

describe("order detail page UI", () => {
  it("renders the Chinese label for completed order status", async () => {
    render(
      await OrderDetailPage({
        params: Promise.resolve({ id: "order-1" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(screen.getByText("已完成")).toBeInTheDocument();
    expect(screen.queryByText("completed")).toBeNull();
  });
});
