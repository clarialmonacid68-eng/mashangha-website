import { describe, expect, it, vi } from "vitest";

import { createDemandDraft } from "@/lib/domain/demands/repositories/supabase";
import { submitDeveloperApplication } from "@/lib/domain/developers/service";
import {
  createProductForReview,
  purchaseProduct,
} from "@/lib/domain/products/service";
import { SupabaseProductRepository } from "@/lib/domain/products/repositories/supabase";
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
    const repository = {
      create: vi.fn().mockResolvedValue({ id: "quote-1" }),
      selectForOrder: vi.fn().mockResolvedValue({ id: "order-1" }),
    };

    await createQuote("developer-1", "demand-1", {
      amountCents: 120_000,
      deliveryDays: 10,
      expiresAt: "2026-07-20T00:00:00.000Z",
      proposal: "A detailed delivery proposal for the requested application.",
    }, repository as never);
    await selectQuoteForOrder("customer-1", "quote-1", repository as never);

    expect(repository.create).toHaveBeenCalledWith("developer-1", "demand-1", expect.objectContaining({ amountCents: 120_000 }));
    expect(repository.selectForOrder).toHaveBeenCalledWith("customer-1", "quote-1");
  });

  it("submits developer applications through the repository", async () => {
    const repository = {
      submitApplication: vi.fn().mockResolvedValue({ user_id: "developer-1" }),
    };

    await submitDeveloperApplication(
      "developer-1",
      validDeveloperApplication,
      repository as never,
    );

    expect(repository.submitApplication).toHaveBeenCalledWith(
      "developer-1",
      expect.objectContaining({ displayName: "测试开发者" }),
    );
  });

  it("creates and purchases products through actor RPCs", async () => {
    const service = {
      rpc: vi.fn().mockResolvedValue({ data: { id: "product-1" }, error: null }),
    };

    const productRepository = new SupabaseProductRepository(service as never);
    await createProductForReview("developer-1", {
      category: "office_productivity",
      description: "A complete AI workflow product for production teams.",
      fulfillment: "https://example.com/delivery",
      priceYuan: 99,
      summary: "AI workflow automation product",
      title: "AI Workflow Kit",
    }, productRepository);
    await purchaseProduct("customer-1", "product-1", productRepository);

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
