import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/types";
import type {
  DisputeDecision,
  DisputeRepository,
  OpenOrderDisputeInput,
  ResolvedDispute,
} from "@/lib/domain/disputes/repository";

type Service = SupabaseClient<Database>;

const resolutions = {
  accept: { dispute: "resolved_accept", order: "accepted" },
  continue: { dispute: "resolved_continue", order: "in_progress" },
  refund: { dispute: "resolved_refund", order: "refund_review" },
} as const;

export class SupabaseDisputeRepository implements DisputeRepository {
  constructor(private readonly db: Service) {}

  async open(actorId: string, orderId: string, input: OpenOrderDisputeInput) {
    const { data, error } = await this.db.rpc("open_order_dispute_as_actor", {
      dispute_reason: input.reason,
      requested_dispute_resolution: input.requestedResolution,
      target_actor_id: actorId,
      target_order_id: orderId,
    });
    if (error) throw new Error(error.message);
    return data;
  }

  async getParticipantDetail(actorId: string, disputeId: string) {
    const { data, error } = await this.db
      .from("disputes")
      .select("id, order_id, opened_by, reason, requested_resolution, status, resolution_notes, created_at")
      .eq("id", disputeId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;

    const { data: order, error: orderError } = await this.db
      .from("orders")
      .select("customer_id, developer_id")
      .eq("id", data.order_id)
      .maybeSingle();
    if (orderError) throw new Error(orderError.message);
    if (!order || (order.customer_id !== actorId && order.developer_id !== actorId)) return null;
    return data;
  }

  async getAuthorizedEvidence(
    actorId: string,
    disputeId: string,
    storagePath: string,
  ) {
    await this.requireActiveActor(actorId);
    const { data, error } = await this.db
      .from("dispute_evidence")
      .select("id, storage_path, description, submitted_by, created_at")
      .eq("dispute_id", disputeId)
      .eq("storage_path", storagePath)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    if (!(await this.getParticipantDetail(actorId, disputeId))) {
      await this.requireAdmin(actorId);
    }
    return data;
  }

  async listParticipantEvidence(actorId: string, disputeId: string) {
    if (!(await this.getParticipantDetail(actorId, disputeId))) return [];
    const { data, error } = await this.db
      .from("dispute_evidence")
      .select("id, storage_path, description, submitted_by, created_at")
      .eq("dispute_id", disputeId)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async listAdminDisputes(adminId: string) {
    await this.requireAdmin(adminId);
    const { data, error } = await this.db
      .from("disputes")
      .select("id, order_id, opened_by, reason, requested_resolution, status, resolution_notes, created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async resolve(adminId: string, disputeId: string, decision: DisputeDecision, notes: string): Promise<ResolvedDispute> {
    await this.requireAdmin(adminId);
    const mapping = resolutions[decision];
    const { data: existing, error: lookupError } = await this.db
      .from("disputes")
      .select("id, order_id, status")
      .eq("id", disputeId)
      .maybeSingle();
    if (lookupError) throw new Error(lookupError.message);
    if (!existing) throw new Error("争议不存在");
    if (existing.status !== "open" && existing.status !== "investigating") {
      throw new Error("争议已裁决");
    }

    const orderUpdate: Database["public"]["Tables"]["orders"]["Update"] = {
      status: mapping.order,
    };
    if (decision === "accept") orderUpdate.accepted_at = new Date().toISOString();
    const { data: order, error: orderError } = await this.db
      .from("orders")
      .update(orderUpdate)
      .eq("id", existing.order_id)
      .eq("status", "disputed")
      .select()
      .maybeSingle();
    if (orderError) throw new Error(orderError.message);
    if (!order) throw new Error("订单状态已变化，争议无法裁决，请刷新后重试");

    const { data: dispute, error: disputeError } = await this.db
      .from("disputes")
      .update({
        resolution_notes: notes,
        resolved_at: new Date().toISOString(),
        resolved_by: adminId,
        status: mapping.dispute,
      })
      .eq("id", disputeId)
      .select()
      .single();
    if (disputeError) throw new Error(disputeError.message);

    const { error: historyError } = await this.db.from("order_status_history").insert({
      actor_id: adminId,
      from_status: "disputed",
      order_id: order.id,
      reason: notes,
      to_status: mapping.order,
    });
    if (historyError) throw new Error(historyError.message);

    const { error: auditError } = await this.db.from("audit_logs").insert({
      action: `dispute.resolve_${decision}`,
      actor_id: adminId,
      entity_id: dispute.id,
      entity_type: "dispute",
      metadata: { notes, orderId: order.id },
    });
    if (auditError) throw new Error(auditError.message);
    return { customerId: order.customer_id, developerId: order.developer_id, dispute, order };
  }

  private async requireAdmin(adminId: string) {
    const { data: role, error: roleError } = await this.db
      .from("user_roles")
      .select("user_id")
      .eq("user_id", adminId)
      .eq("role", "admin")
      .maybeSingle();
    if (roleError) throw new Error(roleError.message);
    const { data: profile, error: profileError } = await this.db
      .from("profiles")
      .select("id")
      .eq("id", adminId)
      .eq("is_suspended", false)
      .maybeSingle();
    if (profileError) throw new Error(profileError.message);
    if (!role || !profile) throw new Error("无权进行争议裁决");
  }

  private async requireActiveActor(actorId: string) {
    const { data, error } = await this.db
      .from("profiles")
      .select("id")
      .eq("id", actorId)
      .eq("is_suspended", false)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("dispute_actor_unavailable");
  }
}
