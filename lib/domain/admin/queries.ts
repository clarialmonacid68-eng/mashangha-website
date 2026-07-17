import {
  getAdminRepository,
  type AdminRepository,
  type AdminUserFilters,
} from "@/lib/domain/admin/repository";

export type { AdminUserFilters };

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
