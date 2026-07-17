import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notifications/repository", () => ({
  createServiceInAppNotification: vi.fn(async () => undefined),
}));
vi.mock("@/lib/observability/logger", () => ({
  logBusinessEvent: vi.fn(),
}));

import { createServiceInAppNotification } from "@/lib/notifications/repository";
import type { DisputeRepository } from "@/lib/domain/disputes/repository";
import {
  getWorkspaceDisputeDetail,
  listAdminDisputes,
  listWorkspaceDisputeEvidence,
  openOrderDispute,
  resolveDisputeByDecision,
} from "@/lib/domain/disputes/service";

function repository(): DisputeRepository {
  return {
    getParticipantDetail: vi.fn(async () => ({ id: "dispute-1" }) as never),
    listAdminDisputes: vi.fn(async () => []),
    listParticipantEvidence: vi.fn(async () => []),
    open: vi.fn(async () => ({ id: "dispute-1", status: "open" }) as never),
    resolve: vi.fn(async () => ({
      customerId: "customer-1",
      developerId: "developer-1",
      dispute: { id: "dispute-1", status: "resolved_refund" },
      order: { id: "order-1", status: "refund_review" },
    }) as never),
  };
}

describe("dispute repository services", () => {
  it("normalizes opening input and delegates participant reads", async () => {
    const repo = repository();

    await openOrderDispute("customer-1", "order-1", {
      reason: "  Detailed dispute reason  ",
      requestedResolution: "refund",
    }, repo);
    await getWorkspaceDisputeDetail("customer-1", "dispute-1", repo);
    await listWorkspaceDisputeEvidence("customer-1", "dispute-1", repo);

    expect(repo.open).toHaveBeenCalledWith("customer-1", "order-1", {
      reason: "Detailed dispute reason",
      requestedResolution: "refund",
    });
    expect(repo.getParticipantDetail).toHaveBeenCalledWith("customer-1", "dispute-1");
    expect(repo.listParticipantEvidence).toHaveBeenCalledWith("customer-1", "dispute-1");
  });

  it("delegates admin lists and emits notifications after a valid ruling", async () => {
    const repo = repository();

    await listAdminDisputes("admin-1", repo);
    await expect(resolveDisputeByDecision({
      adminId: "admin-1",
      decision: "refund",
      disputeId: "dispute-1",
      notes: "  Evidence supports a full refund  ",
    }, repo)).resolves.toEqual({ disputeId: "dispute-1", ok: true });

    expect(repo.listAdminDisputes).toHaveBeenCalledWith("admin-1");
    expect(repo.resolve).toHaveBeenCalledWith(
      "admin-1",
      "dispute-1",
      "refund",
      "Evidence supports a full refund",
    );
    expect(createServiceInAppNotification).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid opening input before touching the repository", async () => {
    const repo = repository();

    await expect(openOrderDispute("customer-1", "order-1", {
      reason: "short",
      requestedResolution: "refund",
    }, repo)).rejects.toThrow("仲裁原因至少 10 个字符");
    expect(repo.open).not.toHaveBeenCalled();
  });
});
