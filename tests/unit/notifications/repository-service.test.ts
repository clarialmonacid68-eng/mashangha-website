import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createNotificationRepository,
  createServiceInAppNotification,
  SupabaseNotificationRepository,
} from "@/lib/notifications/repository";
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
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("uses the Supabase transition adapter by default", () => {
    vi.stubEnv("DATA_BACKEND", "supabase");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-service-key");

    expect(createNotificationRepository()).toBeInstanceOf(
      SupabaseNotificationRepository,
    );

  });

  it("selects PostgreSQL in production with TLS enabled", () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgres://localhost/mshcode_test");
    vi.stubEnv("DATABASE_SSL_MODE", "require");

    expect(createNotificationRepository().constructor.name).toBe(
      "PostgresNotificationRepository",
    );
  });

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
