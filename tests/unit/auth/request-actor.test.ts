import { describe, expect, it } from "vitest";

import { requireActorRole } from "@/lib/auth/actor";

const actor = {
  developerReviewStatus: "approved" as const,
  email: "developer@example.com",
  id: "user-1",
  isSuspended: false,
  roles: ["customer", "developer"] as ("customer" | "developer")[],
  status: "active" as const,
};

describe("request actor authorization", () => {
  it("returns the actor when the required role is present", () => {
    expect(requireActorRole(actor, "developer")).toBe(actor);
  });

  it("rejects an actor without the required role", () => {
    expect(() => requireActorRole(actor, "admin")).toThrow("forbidden");
  });
});
