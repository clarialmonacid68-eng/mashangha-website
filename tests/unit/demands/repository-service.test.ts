import { describe, expect, it, vi } from "vitest";

import type { DemandRepository } from "@/lib/domain/demands/repository";
import {
  createDemandDraft,
  getCustomerDemandQuoteContext,
  listPublishedDemands,
  submitDemandForReview,
} from "@/lib/domain/demands/service";

const validDemand = {
  attachments: [{
    contentType: " text/plain ",
    fileName: " spec.txt ",
    sizeBytes: 12,
    storagePath: " demand/spec.txt ",
  }],
  budgetMaxCents: 200_000,
  budgetMinCents: 100_000,
  cooperationMode: "fixed_scope" as const,
  description: "A detailed production demand for repository contract testing.",
  expectedDeliveryDays: 14,
  projectType: "website" as const,
  title: " Build website ",
};

function repository(): DemandRepository {
  return {
    close: vi.fn(), createDraft: vi.fn(async () => ({ id: "demand-1" }) as never),
    getCustomerQuoteContext: vi.fn(async () => ({ id: "demand-1" }) as never),
    getPublishedDetail: vi.fn(), listCustomer: vi.fn(async () => []),
    listAdmin: vi.fn(async () => []), listPublished: vi.fn(async () => []),
    markMatched: vi.fn(), publish: vi.fn(), reviewAdmin: vi.fn(),
    setAdminSuspended: vi.fn(),
    submitForReview: vi.fn(async () => ({ status: "pending_review" }) as never),
    updateDraft: vi.fn(),
  };
}

describe("demand repository services", () => {
  it("parses a draft and delegates with the server actor", async () => {
    const repo = repository();
    await createDemandDraft("customer-1", validDemand, repo);
    expect(repo.createDraft).toHaveBeenCalledWith("customer-1", expect.objectContaining({
      title: "Build website",
      attachments: [expect.objectContaining({ fileName: "spec.txt" })],
    }));
  });

  it("delegates owner state changes and context", async () => {
    const repo = repository();
    await submitDemandForReview("customer-1", "demand-1", repo);
    await getCustomerDemandQuoteContext("customer-1", "demand-1", repo);
    expect(repo.submitForReview).toHaveBeenCalledWith("customer-1", "demand-1");
    expect(repo.getCustomerQuoteContext).toHaveBeenCalledWith("customer-1", "demand-1");
  });

  it("parses public filters before delegation", async () => {
    const repo = repository();
    await listPublishedDemands({ keyword: " AI ", maxDeliveryDays: 14 }, repo);
    expect(repo.listPublished).toHaveBeenCalledWith({
      keyword: "AI",
      maxDeliveryDays: 14,
    });
  });
});
