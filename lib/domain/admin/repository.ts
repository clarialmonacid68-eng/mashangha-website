import { createServiceClient } from "@/lib/auth/server";
import { PostgresAdminRepository } from "@/lib/domain/admin/repositories/postgres";
import { SupabaseAdminRepository } from "@/lib/domain/admin/repositories/supabase";

export type AdminAppRole = "admin" | "customer" | "developer";
export type AdminReviewStatus = "approved" | "draft" | "pending" | "rejected";

export type AdminUserFilters = {
  developerStatus?: AdminReviewStatus | "none";
  keyword?: string;
  role?: AdminAppRole;
  suspended?: boolean;
  userId?: string;
};

export type AdminDeveloperProfile = {
  headline: string | null;
  rejection_reason?: string | null;
  review_status: AdminReviewStatus | null;
  reviewed_at?: string | null;
  skills?: string[] | null;
};

export type AdminUser = {
  created_at: string | null;
  developer_profiles: AdminDeveloperProfile[] | null;
  display_name: string | null;
  id: string;
  is_suspended: boolean | null;
  updated_at: string | null;
  user_roles: Array<{ role: AdminAppRole | null }> | null;
};

export type AdminUserDemand = {
  budget_max_cents: number;
  budget_min_cents: number;
  created_at: string;
  id: string;
  is_suspended: boolean;
  project_type: string;
  published_at: string | null;
  review_notes: string | null;
  status: string;
  title: string;
};

export type AdminUserOrder = {
  amount_cents: number;
  created_at: string;
  customer_id: string;
  demand_id: string;
  demands?: { title: string | null } | Array<{ title: string | null }> | null;
  developer_id: string;
  id: string;
  is_frozen: boolean;
  paid_at: string | null;
  status: string;
};

export type AdminAuditLog = {
  action: string;
  actor_id: string | null;
  created_at: string;
  entity_id: string;
  entity_type: string;
  id: number | string;
  metadata: unknown;
};

export type AdminAuditFilters = {
  entityType?: string;
  limit?: number;
  userId?: string;
};

export type AdminSuspendedProfile = {
  display_name: string | null;
  id: string;
  is_suspended: boolean;
  updated_at: string;
};

export type AdminAbnormalPayment = {
  amount_cents: number;
  id: string;
  order_id: string;
  provider: string;
  status: string;
  updated_at: string;
};

export type AdminAuditInput = {
  action: string;
  entityId: string;
  entityType: string;
  metadata?: Record<string, unknown>;
};

export type AdminRepository = {
  getUserDetail(adminId: string, userId: string): Promise<AdminUser | null>;
  listAbnormalPayments(adminId: string): Promise<AdminAbnormalPayment[]>;
  listAuditLogs(adminId: string, filters?: AdminAuditFilters): Promise<AdminAuditLog[]>;
  listSuspendedProfiles(adminId: string): Promise<AdminSuspendedProfile[]>;
  listUserDemands(adminId: string, userId: string): Promise<AdminUserDemand[]>;
  listUserOrders(adminId: string, userId: string): Promise<AdminUserOrder[]>;
  listUsers(adminId: string, filters?: AdminUserFilters): Promise<AdminUser[]>;
  recordPaymentReview(adminId: string, paymentId: string, note: string): Promise<void>;
  setUserSuspension(
    adminId: string,
    userId: string,
    suspended: boolean,
    note: string,
  ): Promise<void>;
  writeAudit(adminId: string, input: AdminAuditInput): Promise<void>;
};

let repository: AdminRepository | null = null;

export function getAdminRepository(): AdminRepository {
  if (repository) return repository;

  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");

  if (backend === "supabase") {
    repository = new SupabaseAdminRepository(createServiceClient());
    return repository;
  }

  if (backend === "postgres") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("postgres_business_not_ready_for_production");
    }
    repository = new PostgresAdminRepository();
    return repository;
  }

  throw new Error("data_backend_invalid");
}
