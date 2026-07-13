import { describe, expect, it, vi } from "vitest";

import { createAndSubmitDemandFromForm } from "@/lib/domain/demands/form";
import type { DemandRepository } from "@/lib/domain/demands/repository";

function createRepository() {
  return {
    createDraft: vi.fn().mockResolvedValue({ id: "demand-1" }),
    submitForReview: vi.fn().mockResolvedValue({
      id: "demand-1",
      status: "pending_review",
    }),
  } as unknown as DemandRepository;
}

describe("demand form", () => {
  it("creates and submits a demand through the repository using the customer actor", async () => {
    const repository = createRepository();

    const result = await createAndSubmitDemandFromForm(
      "customer-1",
      {
        budgetMax: "2000",
        budgetMin: "1000",
        cooperationMode: "fixed_scope",
        description:
          "A complete description with delivery scope and acceptance criteria.",
        expectedDeliveryDays: "14",
        projectType: "website",
        title: "Build company website",
      },
      repository,
    );

    expect(result).toEqual({
      demandId: "demand-1",
      ok: true,
      status: "pending_review",
    });
    expect(repository.createDraft).toHaveBeenCalledWith(
      "customer-1",
      expect.objectContaining({ budgetMaxCents: 200_000 }),
    );
    expect(repository.submitForReview).toHaveBeenCalledWith(
      "customer-1",
      "demand-1",
    );
  });
});
