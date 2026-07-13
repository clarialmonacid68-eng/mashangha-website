import { describe, expect, it, vi } from "vitest";

import type { DeveloperRepository } from "@/lib/domain/developers/repository";
import {
  applyForDeveloperRole,
  getDeveloperOwnProfile,
  getPublicDeveloperDetail,
  listPublicDevelopers,
  submitDeveloperApplication,
} from "@/lib/domain/developers/service";

const validApplication = {
  bio: "Experienced application developer serving production delivery teams.",
  city: " Shanghai ",
  contact: " developer@example.com ",
  displayName: " Synthetic Developer ",
  headline: " Production application delivery engineer ",
  payoutSubjectName: " Synthetic Studio ",
  payoutSubjectType: "individual" as const,
  portfolio: {
    description: "A production application and automation delivery case study.",
    imageUrl: "https://example.com/portfolio.png",
    title: " Synthetic delivery workspace ",
    url: "https://example.com/portfolio",
  },
  serviceScopes: [" Enterprise website delivery "],
  skills: [" TypeScript ", " PostgreSQL "],
};

function createRepository(
  overrides: Partial<DeveloperRepository> = {},
): DeveloperRepository {
  return {
    applyForRole: vi.fn(async () => undefined),
    getOwnProfile: vi.fn(async () => null),
    getPublicDetail: vi.fn(async () => null),
    listAdmin: vi.fn(async () => []),
    listPublic: vi.fn(async () => []),
    reviewAdmin: vi.fn(async () => undefined),
    submitApplication: vi.fn(async () => ({ user_id: "developer-1" }) as never),
    ...overrides,
  };
}

describe("developer profile services", () => {
  it("delegates private, public-list, and public-detail reads", async () => {
    const repository = createRepository({
      getOwnProfile: vi.fn(async () => ({
        display_name: "Ada",
        review_status: "approved",
      }) as never),
      getPublicDetail: vi.fn(async () => ({ headline: "AI Builder" }) as never),
      listPublic: vi.fn(async () => [{ user_id: "developer-1" }] as never),
    });

    await expect(
      getDeveloperOwnProfile("developer-1", repository),
    ).resolves.toMatchObject({ display_name: "Ada" });
    await expect(listPublicDevelopers(repository)).resolves.toHaveLength(1);
    await expect(
      getPublicDeveloperDetail("developer-1", repository),
    ).resolves.toMatchObject({ headline: "AI Builder" });

    expect(repository.getOwnProfile).toHaveBeenCalledWith("developer-1");
    expect(repository.listPublic).toHaveBeenCalledOnce();
    expect(repository.getPublicDetail).toHaveBeenCalledWith("developer-1");
  });

  it("applies for the developer role with the server actor id", async () => {
    const repository = createRepository();

    await applyForDeveloperRole("developer-1", repository);

    expect(repository.applyForRole).toHaveBeenCalledWith("developer-1");
  });

  it("parses and trims an application before repository submission", async () => {
    const repository = createRepository();

    await submitDeveloperApplication(
      "developer-1",
      validApplication,
      repository,
    );

    expect(repository.submitApplication).toHaveBeenCalledWith(
      "developer-1",
      expect.objectContaining({
        city: "Shanghai",
        contact: "developer@example.com",
        displayName: "Synthetic Developer",
        skills: ["TypeScript", "PostgreSQL"],
      }),
    );
  });

  it("does not call the repository when application validation fails", async () => {
    const repository = createRepository();

    await expect(
      submitDeveloperApplication(
        "developer-1",
        { ...validApplication, bio: "too short" },
        repository,
      ),
    ).rejects.toThrow("请填写简介");
    expect(repository.submitApplication).not.toHaveBeenCalled();
  });
});
