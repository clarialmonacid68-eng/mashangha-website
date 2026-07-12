import { describe, expect, it, vi } from "vitest";

import type { QuoteRepository } from "@/lib/domain/quotes/repository";
import { createQuote, listDeveloperQuotes, selectQuoteForOrder } from "@/lib/domain/quotes/service";

function repository(): QuoteRepository {
  return {
    create: vi.fn(async () => ({ id: "quote-1" }) as never),
    listDeveloper: vi.fn(async () => []), listForCustomerDemand: vi.fn(async () => []),
    selectForOrder: vi.fn(async () => ({ id: "order-1" }) as never),
  };
}

describe("quote repository services", () => {
  it("validates and delegates a trimmed quote", async () => {
    const repo = repository();
    await createQuote("developer-1", "demand-1", {
      amountCents: 120000, deliveryDays: 10,
      expiresAt: "2026-08-01T00:00:00.000Z",
      proposal: "  A detailed delivery proposal for this customer demand.  ",
    }, repo);
    expect(repo.create).toHaveBeenCalledWith("developer-1", "demand-1", expect.objectContaining({ proposal: "A detailed delivery proposal for this customer demand." }));
  });

  it("delegates selection and developer reads with actor ids", async () => {
    const repo = repository();
    await selectQuoteForOrder("customer-1", "quote-1", repo);
    await listDeveloperQuotes("developer-1", repo);
    expect(repo.selectForOrder).toHaveBeenCalledWith("customer-1", "quote-1");
    expect(repo.listDeveloper).toHaveBeenCalledWith("developer-1");
  });
});
