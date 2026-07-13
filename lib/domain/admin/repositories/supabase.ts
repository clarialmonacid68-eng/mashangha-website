import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database, Json } from "@/lib/db/types";
import type {
  AdminAbnormalPayment,
  AdminAuditFilters,
  AdminAuditInput,
  AdminAuditLog,
  AdminRepository,
  AdminSuspendedProfile,
  AdminUser,
  AdminUserDemand,
  AdminUserFilters,
  AdminUserOrder,
} from "@/lib/domain/admin/repository";

type Service = SupabaseClient<Database>;

const ADMIN_LIST_LIMIT = 50;
const ADMIN_USER_SELECT =
  "id, display_name, is_suspended, created_at, updated_at, user_roles(role), developer_profiles(review_status, headline, rejection_reason, skills, reviewed_at)";
const RISK_LIST_LIMIT = 20;

export class SupabaseAdminRepository implements AdminRepository {
  constructor(private readonly service: Service) {}

  private async assertAdmin(adminId: string) {
    const { data, error } = await this.service
      .from("user_roles")
      .select("user_id")
      .eq("user_id", adminId)
      .eq("role", "admin")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) throw new Error("admin_forbidden");
  }

  private async insertAudit(adminId: string, input: AdminAuditInput) {
    const { error } = await this.service.from("audit_logs").insert({
      action: input.action,
      actor_id: adminId,
      entity_id: input.entityId,
      entity_type: input.entityType,
      metadata: (input.metadata ?? {}) as Json,
    });

    if (error) throw new Error(error.message);
  }

  async listUsers(adminId: string, filters: AdminUserFilters = {}) {
    await this.assertAdmin(adminId);
    let query = this.service
      .from("profiles")
      .select(ADMIN_USER_SELECT)
      .order("updated_at", { ascending: false });

    if (filters.userId) query = query.eq("id", filters.userId);
    if (filters.keyword) {
      query = query.ilike("display_name", `%${filters.keyword}%`);
    }
    if (typeof filters.suspended === "boolean") {
      query = query.eq("is_suspended", filters.suspended);
    }
    if (filters.role) query = query.eq("user_roles.role", filters.role);
    if (filters.developerStatus && filters.developerStatus !== "none") {
      query = query.eq(
        "developer_profiles.review_status",
        filters.developerStatus,
      );
    }

    const { data, error } = await query.limit(ADMIN_LIST_LIMIT);
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as AdminUser[];
  }

  async getUserDetail(adminId: string, userId: string) {
    await this.assertAdmin(adminId);
    const { data, error } = await this.service
      .from("profiles")
      .select(ADMIN_USER_SELECT)
      .eq("id", userId)
      .maybeSingle();

    if (error) throw new Error(error.message);
    return (data ?? null) as unknown as AdminUser | null;
  }

  async listUserDemands(adminId: string, userId: string) {
    await this.assertAdmin(adminId);
    const { data, error } = await this.service
      .from("demands")
      .select(
        "id, title, project_type, status, is_suspended, budget_min_cents, budget_max_cents, created_at, published_at, review_notes",
      )
      .eq("customer_id", userId)
      .order("created_at", { ascending: false });

    if (error) throw new Error(error.message);
    return (data ?? []) as AdminUserDemand[];
  }

  async listUserOrders(adminId: string, userId: string) {
    await this.assertAdmin(adminId);
    const { data, error } = await this.service
      .from("orders")
      .select(
        "id, demand_id, customer_id, developer_id, status, amount_cents, is_frozen, paid_at, created_at, demands(title)",
      )
      .or(`customer_id.eq.${userId},developer_id.eq.${userId}`)
      .order("created_at", { ascending: false });

    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as AdminUserOrder[];
  }

  async listAuditLogs(adminId: string, filters: AdminAuditFilters = {}) {
    await this.assertAdmin(adminId);
    let query = this.service
      .from("audit_logs")
      .select("id, actor_id, action, entity_type, entity_id, metadata, created_at")
      .order("created_at", { ascending: false });

    if (filters.userId) {
      query = query.or(
        `actor_id.eq.${filters.userId},and(entity_type.eq.profile,entity_id.eq.${filters.userId})`,
      );
    }
    if (filters.entityType) {
      query = query.eq("entity_type", filters.entityType);
    }

    const limit = Math.min(Math.max(filters.limit ?? (filters.userId ? 40 : 100), 1), 100);
    const { data, error } = await query.limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as AdminAuditLog[];
  }

  async listSuspendedProfiles(adminId: string) {
    await this.assertAdmin(adminId);
    const { data, error } = await this.service
      .from("profiles")
      .select("id, display_name, is_suspended, updated_at")
      .eq("is_suspended", true)
      .limit(RISK_LIST_LIMIT);

    if (error) throw new Error(error.message);
    return (data ?? []) as AdminSuspendedProfile[];
  }

  async listAbnormalPayments(adminId: string) {
    await this.assertAdmin(adminId);
    const { data, error } = await this.service
      .from("payments")
      .select("id, order_id, status, amount_cents, provider, updated_at")
      .in("status", ["failed", "closed"])
      .limit(RISK_LIST_LIMIT);

    if (error) throw new Error(error.message);
    return (data ?? []) as AdminAbnormalPayment[];
  }

  async setUserSuspension(
    adminId: string,
    userId: string,
    suspended: boolean,
    note: string,
  ) {
    await this.assertAdmin(adminId);
    const { error } = await this.service
      .from("profiles")
      .update({ is_suspended: suspended })
      .eq("id", userId);

    if (error) throw new Error(error.message);
    await this.insertAudit(adminId, {
      action: suspended ? "user.suspend" : "user.unsuspend",
      entityId: userId,
      entityType: "profile",
      metadata: { note },
    });
  }

  async recordPaymentReview(adminId: string, paymentId: string, note: string) {
    await this.assertAdmin(adminId);
    await this.insertAudit(adminId, {
      action: "payment.manual_review",
      entityId: paymentId,
      entityType: "payment",
      metadata: { note },
    });
  }

  async writeAudit(adminId: string, input: AdminAuditInput) {
    await this.assertAdmin(adminId);
    await this.insertAudit(adminId, input);
  }
}
