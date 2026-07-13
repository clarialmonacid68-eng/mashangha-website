import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/types";
import { PostgresNotificationRepository } from "@/lib/notifications/repositories/postgres";
import { SupabaseNotificationRepository } from "@/lib/notifications/repositories/supabase";
import type {
  MarketplaceNotificationEvent,
  NotificationRepository,
} from "@/lib/notifications/types";
import { securityLog } from "@/lib/observability/logger";

export { SupabaseNotificationRepository } from "@/lib/notifications/repositories/supabase";

export function createServiceNotificationRepository() {
  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) return null;

  return new SupabaseNotificationRepository(
    createClient<Database>(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    }),
  );
}

export function createNotificationRepository(): NotificationRepository {
  const backend = process.env.DATA_BACKEND;
  if (backend === "postgres") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("postgres_business_not_ready_for_production");
    }
    return new PostgresNotificationRepository();
  }
  if (backend && backend !== "supabase") {
    throw new Error(`unsupported_data_backend:${backend}`);
  }
  const repository = createServiceNotificationRepository();
  if (!repository) throw new Error("notification_repository_unavailable");
  return repository;
}

export async function createServiceInAppNotification(
  event: MarketplaceNotificationEvent,
  factory: () => NotificationRepository = createNotificationRepository,
) {
  try {
    await factory().createInApp(event);
  } catch (error) {
    securityLog("notification.create_failed", {
      error: error instanceof Error ? error.message : "unknown",
      eventKey: event.eventKey,
      recipientId: event.recipientId,
    });
  }
}
