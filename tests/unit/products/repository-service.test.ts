import { describe, expect, it, vi } from "vitest";

import type { ProductRepository } from "@/lib/domain/products/repository";
import {
  createProductForReview,
  getPublishedProduct,
  listAdminProducts,
  listBuyerPurchases,
  listPublishedProducts,
  listSellerProducts,
  purchaseProduct,
  reviewProduct,
  setProductSuspension,
} from "@/lib/domain/products/service";

function repository(): ProductRepository {
  return {
    createForReview: vi.fn(async () => ({ id: "product-1" }) as never),
    createPurchaseIntent: vi.fn(async () => ({ id: "purchase-1" }) as never),
    getPublished: vi.fn(),
    listAdmin: vi.fn(async () => []),
    listBuyerPurchases: vi.fn(async () => []),
    listPublished: vi.fn(async () => []),
    listSeller: vi.fn(async () => []),
    review: vi.fn(async () => ({ id: "product-1" }) as never),
    setSuspended: vi.fn(async () => ({ id: "product-1" }) as never),
  };
}

describe("product repository services", () => {
  it("delegates public, seller, buyer and admin reads", async () => {
    const repo = repository();
    await listPublishedProducts({ category: "automation_tool", keyword: " CRM, AI " }, repo);
    await getPublishedProduct("product-1", repo);
    await listSellerProducts("seller-1", repo);
    await listBuyerPurchases("buyer-1", repo);
    await listAdminProducts("admin-1", repo);
    expect(repo.listPublished).toHaveBeenCalledWith({ category: "automation_tool", keyword: "CRM AI" });
    expect(repo.getPublished).toHaveBeenCalledWith("product-1");
    expect(repo.listSeller).toHaveBeenCalledWith("seller-1");
    expect(repo.listBuyerPurchases).toHaveBeenCalledWith("buyer-1");
    expect(repo.listAdmin).toHaveBeenCalledWith("admin-1");
  });

  it("parses submission and delegates purchase and moderation", async () => {
    const repo = repository();
    await createProductForReview("seller-1", {
      category: "automation_tool",
      description: "A sufficiently detailed product description.",
      fulfillment: "  license-key  ",
      priceYuan: 120,
      summary: "Useful automation",
      title: "Automation App",
    }, repo);
    await purchaseProduct("buyer-1", "product-1", repo);
    await reviewProduct({ adminId: "admin-1", decision: "approve", note: " approved ", productId: "product-1" }, repo);
    await setProductSuspension({ adminId: "admin-1", note: " policy ", productId: "product-1", suspended: true }, repo);
    expect(repo.createForReview).toHaveBeenCalledWith("seller-1", expect.objectContaining({ fulfillment: "license-key", priceCents: 12000 }));
    expect(repo.createPurchaseIntent).toHaveBeenCalledWith("buyer-1", "product-1");
    expect(repo.review).toHaveBeenCalledWith("admin-1", "product-1", "approve", "approved");
    expect(repo.setSuspended).toHaveBeenCalledWith("admin-1", "product-1", true, "policy");
  });
});
