import { describe, expect, it, vi } from "vitest";

import {
  listAdminDemands,
  reviewDemand,
  setDemandSuspension,
} from "@/lib/domain/demands/service";
import type { DemandRepository } from "@/lib/domain/demands/repository";
import {
  listAdminDevelopers,
  reviewDeveloperProfile,
} from "@/lib/domain/developers/service";
import type { DeveloperRepository } from "@/lib/domain/developers/repository";
import { setOrderFrozen } from "@/lib/domain/orders/governance";
import { listAdminOrders } from "@/lib/domain/orders/queries";
import type { OrderRepository } from "@/lib/domain/orders/repository";

describe("domain-owned admin governance services", () => {
  it("delegates demand administration with trimmed decisions and notes", async () => {
    const repository = {
      listAdmin: vi.fn(async () => []),
      reviewAdmin: vi.fn(async () => undefined),
      setAdminSuspended: vi.fn(async () => undefined),
    } as unknown as DemandRepository;

    await listAdminDemands("admin-1", repository);
    await expect(
      reviewDemand(
        {
          adminId: "admin-1",
          decision: "approve",
          demandId: "demand-1",
          note: "  verified scope  ",
        },
        repository,
      ),
    ).resolves.toEqual({ entityId: "demand-1", ok: true });
    await setDemandSuspension(
      {
        adminId: "admin-1",
        demandId: "demand-1",
        note: "  policy violation  ",
        suspended: true,
      },
      repository,
    );

    expect(repository.listAdmin).toHaveBeenCalledWith("admin-1");
    expect(repository.reviewAdmin).toHaveBeenCalledWith(
      "admin-1",
      "demand-1",
      "approve",
      "verified scope",
    );
    expect(repository.setAdminSuspended).toHaveBeenCalledWith(
      "admin-1",
      "demand-1",
      true,
      "policy violation",
    );
  });

  it("rejects invalid demand moderation before repository access", async () => {
    const repository = {
      reviewAdmin: vi.fn(),
      setAdminSuspended: vi.fn(),
    } as unknown as DemandRepository;

    await expect(
      reviewDemand(
        {
          adminId: "admin-1",
          decision: "maybe",
          demandId: "demand-1",
          note: " ",
        },
        repository,
      ),
    ).resolves.toEqual({ ok: false, reason: "missing_note" });
    await expect(
      setDemandSuspension(
        {
          adminId: "admin-1",
          demandId: "demand-1",
          note: " ",
          suspended: true,
        },
        repository,
      ),
    ).rejects.toThrow("暂停或恢复必须填写原因");

    expect(repository.reviewAdmin).not.toHaveBeenCalled();
    expect(repository.setAdminSuspended).not.toHaveBeenCalled();
  });

  it("delegates developer review with explicit administrator context", async () => {
    const repository = {
      listAdmin: vi.fn(async () => []),
      reviewAdmin: vi.fn(async () => undefined),
    } as unknown as DeveloperRepository;

    await listAdminDevelopers("admin-1", repository);
    await expect(
      reviewDeveloperProfile(
        {
          adminId: "admin-1",
          decision: "reject",
          developerId: "developer-1",
          note: "  incomplete portfolio  ",
        },
        repository,
      ),
    ).resolves.toEqual({ entityId: "developer-1", ok: true });

    expect(repository.listAdmin).toHaveBeenCalledWith("admin-1");
    expect(repository.reviewAdmin).toHaveBeenCalledWith(
      "admin-1",
      "developer-1",
      "reject",
      "incomplete portfolio",
    );
  });

  it("rejects invalid developer review before repository access", async () => {
    const repository = {
      reviewAdmin: vi.fn(),
    } as unknown as DeveloperRepository;

    await expect(
      reviewDeveloperProfile(
        {
          adminId: "admin-1",
          decision: "maybe",
          developerId: "developer-1",
          note: " ",
        },
        repository,
      ),
    ).resolves.toEqual({ ok: false, reason: "missing_note" });

    expect(repository.reviewAdmin).not.toHaveBeenCalled();
  });

  it("delegates order administration and validates freeze notes", async () => {
    const repository = {
      listAdmin: vi.fn(async () => []),
      setAdminFrozen: vi.fn(async () => undefined),
    } as unknown as OrderRepository;

    await listAdminOrders("admin-1", repository);
    await setOrderFrozen(
      {
        adminId: "admin-1",
        frozen: true,
        note: "  dispute investigation  ",
        orderId: "order-1",
      },
      repository,
    );

    expect(repository.listAdmin).toHaveBeenCalledWith("admin-1");
    expect(repository.setAdminFrozen).toHaveBeenCalledWith(
      "admin-1",
      "order-1",
      true,
      "dispute investigation",
    );

    await expect(
      setOrderFrozen(
        {
          adminId: "admin-1",
          frozen: false,
          note: " ",
          orderId: "order-1",
        },
        repository,
      ),
    ).rejects.toThrow("冻结或解冻必须填写原因");
  });
});
