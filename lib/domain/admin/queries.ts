import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/types";
import {
  getAdminRepository,
  type AdminRepository,
  type AdminUserFilters,
} from "@/lib/domain/admin/repository";

export type { AdminUserFilters };

/**
 * Read-only list queries for the admin console. They run with a service-role
 * client (admin pages call requireAdmin first) and return bounded recent rows
 * for each moderated entity. Centralising them keeps admin pages as thin
 * display layers with no inline data access.
 */

type Service = SupabaseClient<Database>;

const ADMIN_LIST_LIMIT = 50;
function normalizeUserFilters(filters: AdminUserFilters) {
  const keyword = filters.keyword?.trim().replace(/\s+/g, " ");
  const userId = filters.userId?.trim();
  return {
    ...filters,
    keyword: keyword || undefined,
    userId: userId || undefined,
  };
}

export function listAdminUsers(
  adminId: string,
  filters: AdminUserFilters = {},
  repository: AdminRepository = getAdminRepository(),
) {
  return repository.listUsers(adminId, normalizeUserFilters(filters));
}

export function getAdminUserDetail(
  adminId: string,
  userId: string,
  repository: AdminRepository = getAdminRepository(),
) {
  return repository.getUserDetail(adminId, userId);
}

export function listAdminUserDemands(
  adminId: string,
  userId: string,
  repository: AdminRepository = getAdminRepository(),
) {
  return repository.listUserDemands(adminId, userId);
}

export function listAdminUserOrders(
  adminId: string,
  userId: string,
  repository: AdminRepository = getAdminRepository(),
) {
  return repository.listUserOrders(adminId, userId);
}

export function listAdminUserAuditLogs(
  adminId: string,
  userId: string,
  repository: AdminRepository = getAdminRepository(),
) {
  return repository.listAuditLogs(adminId, { userId });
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

export function listAdminAuditLogs(
  adminId: string,
  repository: AdminRepository = getAdminRepository(),
) {
  return repository.listAuditLogs(adminId, {});
}

export function listSuspendedProfiles(
  adminId: string,
  repository: AdminRepository = getAdminRepository(),
) {
  return repository.listSuspendedProfiles(adminId);
}

export function listAbnormalPayments(
  adminId: string,
  repository: AdminRepository = getAdminRepository(),
) {
  return repository.listAbnormalPayments(adminId);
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
