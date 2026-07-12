import { describe, expect, it, vi } from "vitest";

import type { DisputeRepository } from "@/lib/domain/disputes/repository";
import { resolveDisputeByDecision } from "@/lib/domain/disputes/service";

function repository(): DisputeRepository {
  return {
    getParticipantDetail: vi.fn(),
    listAdminDisputes: vi.fn(),
    listParticipantEvidence: vi.fn(),
    open: vi.fn(),
    resolve: vi.fn(() => {
      throw new Error("database should not be touched for invalid dispute decisions");
    }),
  };
}

describe("resolveDisputeByDecision", () => {
  it("rejects invalid decisions before touching the database", async () => {
    await expect(
      resolveDisputeByDecision({
        adminId: "admin-1",
        decision: "invalid",
        disputeId: "dispute-1",
        notes: "Needs a decision",
      }, repository()),
    ).resolves.toEqual({ ok: false, reason: "invalid" });
  });

  it("rejects blank notes before touching the database", async () => {
    await expect(
      resolveDisputeByDecision({
        adminId: "admin-1",
        decision: "continue",
        disputeId: "dispute-1",
        notes: " ",
      }, repository()),
    ).resolves.toEqual({ ok: false, reason: "invalid" });
  });
});
