import { beforeEach, describe, expect, it, vi } from "vitest";

import { createServiceInAppNotification } from "@/lib/notifications/repository";
import type {
  MarketplaceNotificationEvent,
  NotificationRepository,
} from "@/lib/notifications/types";
import { securityLog } from "@/lib/observability/logger";

vi.mock("@/lib/observability/logger", () => ({ securityLog: vi.fn() }));

const event: MarketplaceNotificationEvent = {
  eventKey: "message:message-1",
  recipientId: "recipient-1",
  title: "新消息",
  type: "message_created",
};

describe("service notification repository boundary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("logs and swallows repository factory failures", async () => {
    const factory = () => {
      throw new Error("configuration unavailable");
    };

    await expect(
      createServiceInAppNotification(event, factory),
    ).resolves.toBeUndefined();

    expect(securityLog).toHaveBeenCalledWith(
      "notification.create_failed",
      expect.objectContaining({
        error: "configuration unavailable",
        eventKey: event.eventKey,
        recipientId: event.recipientId,
      }),
    );
  });

  it("logs and swallows repository write failures", async () => {
    const repository: NotificationRepository = {
      createInApp: vi.fn(async () => {
        throw new Error("database unavailable");
      }),
      listForRecipient: vi.fn(),
    };

    await expect(
      createServiceInAppNotification(event, () => repository),
    ).resolves.toBeUndefined();

    expect(securityLog).toHaveBeenCalledWith(
      "notification.create_failed",
      expect.objectContaining({ error: "database unavailable" }),
    );
  });
});
