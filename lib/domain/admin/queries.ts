import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/types";

/**
 * Read-only list queries for the admin console. They run with a service-role
 * client (admin pages call requireAdmin first) and return bounded recent rows
 * for each moderated entity. Centralising them keeps admin pages as thin
 * display layers with no inline data access.
 */

type Service = SupabaseClient<Database>;

const ADMIN_LIST_LIMIT = 50;
const ADMIN_USER_SELECT =
  "id, display_name, is_suspended, created_at, updated_at, user_roles(role), developer_profiles(review_status, headline, skills, reviewed_at)";

type AdminAppRole = Database["public"]["Enums"]["app_role"];
type AdminReviewStatus = Database["public"]["Enums"]["review_status"];

export type AdminUserFilters = {
  developerStatus?: AdminReviewStatus | "none";
  keyword?: string;
  role?: AdminAppRole;
  suspended?: boolean;
  userId?: string;
};

export async function listAdminUsers(
  service: Service,
  filters: AdminUserFilters = {},
) {
  let query = service
    .from("profiles")
    .select(ADMIN_USER_SELECT)
    .order("updated_at", { ascending: false });

  const userId = filters.userId?.trim();
  const keyword = filters.keyword?.trim();

  if (userId) {
    query = query.eq("id", userId);
  }

  if (keyword) {
    query = query.ilike("display_name", `%${keyword}%`);
  }

  if (typeof filters.suspended === "boolean") {
    query = query.eq("is_suspended", filters.suspended);
  }

  if (filters.role) {
    query = query.eq("user_roles.role", filters.role);
  }

  if (filters.developerStatus && filters.developerStatus !== "none") {
    query = query.eq(
      "developer_profiles.review_status",
      filters.developerStatus,
    );
  }

  const { data, error } = await query.limit(ADMIN_LIST_LIMIT);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function getAdminUserDetail(service: Service, userId: string) {
  const { data, error } = await service
    .from("profiles")
    .select(ADMIN_USER_SELECT)
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data ?? null;
}

export async function listAdminUserDemands(service: Service, userId: string) {
  const { data, error } = await service
    .from("demands")
    .select(
      "id, title, project_type, status, is_suspended, budget_min_cents, budget_max_cents, created_at, published_at, review_notes",
    )
    .eq("customer_id", userId)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listAdminUserOrders(service: Service, userId: string) {
  const { data, error } = await service
    .from("orders")
    .select(
      "id, demand_id, customer_id, developer_id, status, amount_cents, is_frozen, paid_at, created_at, demands(title)",
    )
    .or(`customer_id.eq.${userId},developer_id.eq.${userId}`)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listAdminUserAuditLogs(service: Service, userId: string) {
  const { data, error } = await service
    .from("audit_logs")
    .select("id, actor_id, action, entity_type, entity_id, metadata, created_at")
    .or(`actor_id.eq.${userId},and(entity_type.eq.profile,entity_id.eq.${userId})`)
    .order("created_at", { ascending: false })
    .limit(40);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listAdminDemands(service: Service) {
  const { data, error } = await service
    .from("demands")
    .select(
      "id, title, description, status, review_notes, is_suspended, customer_id, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(ADMIN_LIST_LIMIT);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listAdminProducts(service: Service) {
  const { data, error } = await service
    .from("products")
    .select(
      "id, title, summary, category, price_cents, status, review_notes, is_suspended, seller_id, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(ADMIN_LIST_LIMIT);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listAdminOrders(service: Service) {
  const { data, error } = await service
    .from("orders")
    .select(
      "id, status, amount_cents, customer_id, developer_id, paid_at, is_frozen, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(ADMIN_LIST_LIMIT);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listAdminDisputes(service: Service) {
  const { data, error } = await service
    .from("disputes")
    .select(
      "id, order_id, status, reason, requested_resolution, resolution_notes, opened_by, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(ADMIN_LIST_LIMIT);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listAdminAuditLogs(service: Service) {
  const { data, error } = await service
    .from("audit_logs")
    .select("id, actor_id, action, entity_type, entity_id, metadata, created_at")
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

const RISK_LIST_LIMIT = 20;

export async function listSuspendedProfiles(service: Service) {
  const { data, error } = await service
    .from("profiles")
    .select("id, display_name, is_suspended, updated_at")
    .eq("is_suspended", true)
    .limit(RISK_LIST_LIMIT);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listAbnormalPayments(service: Service) {
  const { data, error } = await service
    .from("payments")
    .select("id, order_id, status, amount_cents, provider, updated_at")
    .in("status", ["failed", "closed"])
    .limit(RISK_LIST_LIMIT);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listAdminDevelopers(service: Service) {
  const { data, error } = await service
    .from("developer_profiles")
    .select(
      "user_id, display_name, headline, bio, skills, review_status, rejection_reason, reviewed_at",
    )
    .order("updated_at", { ascending: false })
    .limit(ADMIN_LIST_LIMIT);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listDeveloperReviewAuditLogs(service: Service) {
  const { data, error } = await service
    .from("audit_logs")
    .select("entity_id, metadata, created_at")
    .eq("entity_type", "developer_profile")
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}
