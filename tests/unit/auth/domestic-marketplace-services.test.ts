import { describe, expect, it, vi } from "vitest";

import { createDemandDraft } from "@/lib/domain/demands/service";
import { submitDeveloperApplication } from "@/lib/domain/developers/service";
import {
  createProductForReview,
  purchaseProduct,
} from "@/lib/domain/products/service";
import {
  createQuote,
  selectQuoteForOrder,
} from "@/lib/domain/quotes/service";

const validDemand = {
  attachments: [],
  budgetMaxCents: 200_000,
  budgetMinCents: 100_000,
  cooperationMode: "fixed_scope" as const,
  description: "Build a production-ready website with clear acceptance criteria.",
  expectedDeliveryDays: 14,
  projectType: "website" as const,
  title: "Build company website",
};

const validDeveloperApplication = {
  bio: "Experienced AI application developer serving production teams.",
  city: "西安",
  contact: "developer@example.com",
  displayName: "测试开发者",
  headline: "AI 应用交付顾问",
  payoutSubjectName: "测试开发工作室",
  payoutSubjectType: "individual" as const,
  portfolio: {
    description: "A production website and workflow automation case study.",
    imageUrl: "https://example.com/portfolio.png",
    title: "企业 AI 工作台",
    url: "https://example.com/portfolio",
  },
  serviceScopes: ["企业官网开发"],
  skills: ["Next.js", "PostgreSQL"],
};

describe("domestic marketplace service actors", () => {
  it("uses the explicit customer id when creating a demand", async () => {
    const query = {
      insert: vi.fn(),
      select: vi.fn(),
      single: vi.fn().mockResolvedValue({ data: { id: "demand-1" }, error: null }),
    };
    query.insert.mockReturnValue(query);
    query.select.mockReturnValue(query);
    const service = { from: vi.fn().mockReturnValue(query) };

    await createDemandDraft(service as never, "customer-1", validDemand);

    expect(query.insert).toHaveBeenCalledWith(
      expect.objectContaining({ customer_id: "customer-1" }),
    );
  });

  it("uses actor-aware quote RPCs", async () => {
    const service = {
      rpc: vi.fn().mockResolvedValue({ data: { id: "quote-1" }, error: null }),
    };

    await createQuote(service as never, "developer-1", "demand-1", {
      amountCents: 120_000,
      deliveryDays: 10,
      expiresAt: "2026-07-20T00:00:00.000Z",
      proposal: "A detailed delivery proposal for the requested application.",
    });
    await selectQuoteForOrder(service as never, "customer-1", "quote-1");

    expect(service.rpc).toHaveBeenNthCalledWith(1, "create_quote_as_actor", {
      target_actor_id: "developer-1",
      target_amount_cents: 120_000,
      target_delivery_days: 10,
      target_demand_id: "demand-1",
      target_expires_at: "2026-07-20T00:00:00.000Z",
      target_proposal: "A detailed delivery proposal for the requested application.",
    });
    expect(service.rpc).toHaveBeenNthCalledWith(
      2,
      "select_quote_for_order_as_actor",
      {
        target_actor_id: "customer-1",
        target_quote_id: "quote-1",
      },
    );
  });

  it("submits developer applications through the actor RPC", async () => {
    const service = {
      rpc: vi.fn().mockResolvedValue({ data: { user_id: "developer-1" }, error: null }),
    };

    await submitDeveloperApplication(
      service as never,
      "developer-1",
      validDeveloperApplication,
    );

    expect(service.rpc).toHaveBeenCalledWith(
      "submit_developer_application_as_actor",
      expect.objectContaining({ target_actor_id: "developer-1" }),
    );
  });

  it("creates and purchases products through actor RPCs", async () => {
    const service = {
      rpc: vi.fn().mockResolvedValue({ data: { id: "product-1" }, error: null }),
    };

    await createProductForReview(service as never, "developer-1", {
      category: "office_productivity",
      description: "A complete AI workflow product for production teams.",
      fulfillment: "https://example.com/delivery",
      priceYuan: 99,
      summary: "AI workflow automation product",
      title: "AI Workflow Kit",
    });
    await purchaseProduct(service as never, "customer-1", "product-1");

    expect(service.rpc).toHaveBeenNthCalledWith(
      1,
      "create_product_for_review_as_actor",
      expect.objectContaining({ target_actor_id: "developer-1" }),
    );
    expect(service.rpc).toHaveBeenNthCalledWith(
      2,
      "purchase_product_as_actor",
      {
        target_actor_id: "customer-1",
        target_product_id: "product-1",
      },
    );
  });
});
