import { describe, expect, it, vi } from "vitest";

import { listWorkspaceNotifications } from "@/lib/domain/notifications/queries";
import type { NotificationRepository } from "@/lib/notifications/types";

describe("workspace notification queries", () => {
  it("delegates an explicit recipient and fixed page size", async () => {
    const repository: NotificationRepository = {
      createInApp: vi.fn(),
      listForRecipient: vi.fn(async () => []),
    };

    await expect(
      listWorkspaceNotifications("actor-1", repository),
    ).resolves.toEqual([]);

    expect(repository.listForRecipient).toHaveBeenCalledWith("actor-1", 50);
  });

  it("propagates repository read failures", async () => {
    const repository: NotificationRepository = {
      createInApp: vi.fn(),
      listForRecipient: vi.fn(async () => {
        throw new Error("notification_database_unavailable");
      }),
    };

    await expect(
      listWorkspaceNotifications("actor-1", repository),
    ).rejects.toThrow("notification_database_unavailable");
  });
});
