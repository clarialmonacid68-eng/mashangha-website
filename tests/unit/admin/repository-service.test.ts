import { describe, expect, it, vi } from "vitest";

import {
  getAdminUserDetail,
  listAbnormalPayments,
  listAdminAuditLogs,
  listAdminUserAuditLogs,
  listAdminUserDemands,
  listAdminUserOrders,
  listAdminUsers,
  listSuspendedProfiles,
} from "@/lib/domain/admin/queries";
import {
  recordPaymentReview,
  setUserSuspension,
} from "@/lib/domain/admin/governance";
import type { AdminRepository } from "@/lib/domain/admin/repository";

function createRepository(): AdminRepository {
  return {
    getUserDetail: vi.fn().mockResolvedValue(null),
    listAbnormalPayments: vi.fn().mockResolvedValue([]),
    listAuditLogs: vi.fn().mockResolvedValue([]),
    listSuspendedProfiles: vi.fn().mockResolvedValue([]),
    listUserDemands: vi.fn().mockResolvedValue([]),
    listUserOrders: vi.fn().mockResolvedValue([]),
    listUsers: vi.fn().mockResolvedValue([]),
    recordPaymentReview: vi.fn().mockResolvedValue(undefined),
    setUserSuspension: vi.fn().mockResolvedValue(undefined),
    writeAudit: vi.fn().mockResolvedValue(undefined),
  };
}

describe("admin repository services", () => {
  it("normalizes user filters and delegates with an explicit administrator", async () => {
    const repository = createRepository();

    await listAdminUsers(
      "admin-1",
      {
        developerStatus: "approved",
        keyword: "  Ada   Lovelace  ",
        role: "developer",
        suspended: true,
        userId: "  user-1  ",
      },
      repository,
    );

    expect(repository.listUsers).toHaveBeenCalledWith("admin-1", {
      developerStatus: "approved",
      keyword: "Ada Lovelace",
      role: "developer",
      suspended: true,
      userId: "user-1",
    });
  });

  it("delegates all common reads with an explicit administrator", async () => {
    const repository = createRepository();

    await getAdminUserDetail("admin-1", "user-1", repository);
    await listAdminUserDemands("admin-1", "user-1", repository);
    await listAdminUserOrders("admin-1", "user-1", repository);
    await listAdminUserAuditLogs("admin-1", "user-1", repository);
    await listAdminAuditLogs("admin-1", repository);
    await listSuspendedProfiles("admin-1", repository);
    await listAbnormalPayments("admin-1", repository);

    expect(repository.getUserDetail).toHaveBeenCalledWith("admin-1", "user-1");
    expect(repository.listUserDemands).toHaveBeenCalledWith("admin-1", "user-1");
    expect(repository.listUserOrders).toHaveBeenCalledWith("admin-1", "user-1");
    expect(repository.listAuditLogs).toHaveBeenNthCalledWith(1, "admin-1", {
      userId: "user-1",
    });
    expect(repository.listAuditLogs).toHaveBeenNthCalledWith(2, "admin-1", {});
    expect(repository.listSuspendedProfiles).toHaveBeenCalledWith("admin-1");
    expect(repository.listAbnormalPayments).toHaveBeenCalledWith("admin-1");
  });

  it("trims the suspension note before delegation", async () => {
    const repository = createRepository();

    await setUserSuspension(
      {
        adminId: "admin-1",
        note: "  repeated abuse  ",
        suspended: true,
        userId: "user-1",
      },
      repository,
    );

    expect(repository.setUserSuspension).toHaveBeenCalledWith(
      "admin-1",
      "user-1",
      true,
      "repeated abuse",
    );
  });

  it("rejects a blank suspension note without touching the repository", async () => {
    const repository = createRepository();

    await expect(
      setUserSuspension(
        {
          adminId: "admin-1",
          note: "   ",
          suspended: true,
          userId: "user-1",
        },
        repository,
      ),
    ).rejects.toThrow("封禁或解封必须填写原因");

    expect(repository.setUserSuspension).not.toHaveBeenCalled();
  });

  it("rejects administrator self-suspension without touching the repository", async () => {
    const repository = createRepository();

    await expect(
      setUserSuspension(
        {
          adminId: "admin-1",
          note: "testing",
          suspended: true,
          userId: "admin-1",
        },
        repository,
      ),
    ).rejects.toThrow("admin_self_suspension_forbidden");

    expect(repository.setUserSuspension).not.toHaveBeenCalled();
  });

  it("records a trimmed abnormal-payment review conclusion", async () => {
    const repository = createRepository();

    await recordPaymentReview(
      {
        adminId: "admin-1",
        note: "  provider confirmed failure  ",
        paymentId: "payment-1",
      },
      repository,
    );

    expect(repository.recordPaymentReview).toHaveBeenCalledWith(
      "admin-1",
      "payment-1",
      "provider confirmed failure",
    );
  });

  it("rejects a blank payment review conclusion without touching the repository", async () => {
    const repository = createRepository();

    await expect(
      recordPaymentReview(
        { adminId: "admin-1", note: " ", paymentId: "payment-1" },
        repository,
      ),
    ).rejects.toThrow("人工核对必须填写结论");

    expect(repository.recordPaymentReview).not.toHaveBeenCalled();
  });
});
