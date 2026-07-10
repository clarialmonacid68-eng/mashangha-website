import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/types";

/**
 * Read-only notification queries for workspace pages. They use the service
 * client and therefore always scope results to the explicit recipient.
 */

type Service = SupabaseClient<Database>;

export async function listWorkspaceNotifications(
  service: Service,
  actorId: string,
) {
  const { data, error } = await service
    .from("notifications")
    .select("id, title, body, event_type, read_at, created_at")
    .eq("recipient_id", actorId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}
