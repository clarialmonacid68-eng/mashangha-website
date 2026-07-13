import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database, Json } from "@/lib/db/types";
import type {
  FinalizeRefundOutcome,
  FinancialRepository,
  PreparedRefund,
} from "@/lib/domain/finance/repository";

type Service = SupabaseClient<Database>;

export class SupabaseFinancialRepository implements FinancialRepository {
  constructor(private readonly db: Service) {}

  async completeAcceptedWithoutSettlement(actorId: string, orderId: string) {
    const { data, error } = await this.db.rpc(
      "complete_accepted_order_without_settlement_as_actor",
      { target_actor_id: actorId, target_order_id: orderId },
    );
    if (error) throw new Error(error.message);
    return {
      customerId: data.customer_id,
      developerId: data.developer_id,
      order: data,
    };
  }

  async prepareFullRefund(
    adminId: string,
    orderId: string,
    reason: string,
  ): Promise<PreparedRefund> {
    await this.requireAdmin(adminId);
    const { data: order, error: orderError } = await this.db
      .from("orders")
      .select("id,status,customer_id,developer_id")
      .eq("id", orderId)
      .single();
    if (orderError) throw new Error(orderError.message);

    const { data: payment, error: paymentError } = await this.db
      .from("payments")
      .select("id,amount_cents,provider_transaction_id")
      .eq("order_id", orderId)
      .eq("status", "succeeded")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (paymentError) throw new Error(paymentError.message);
    if (!payment?.provider_transaction_id) throw new Error("financial_successful_payment_missing");

    const { data: share, error: shareError } = await this.db
      .from("profit_shares")
      .select("status")
      .eq("order_id", orderId)
      .maybeSingle();
    if (shareError) throw new Error(shareError.message);
    if (share?.status === "succeeded") throw new Error("financial_share_already_succeeded");

    const platformRefundNo = `mock-refund-${orderId}`;
    const { data: existing, error: existingError } = await this.db
      .from("refunds")
      .select("id,status")
      .eq("platform_refund_no", platformRefundNo)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    if (existing?.status === "succeeded") {
      if (order.status !== "refunded") throw new Error("financial_refund_state_conflict");
      return {
        customerId: order.customer_id,
        developerId: order.developer_id,
        kind: "already_succeeded",
        orderId,
        refundId: existing.id,
      };
    }
    if (existing?.status === "processing") {
      if (order.status !== "refunding") throw new Error("financial_refund_state_conflict");
      return providerCall(existing.id, payment.amount_cents, platformRefundNo, payment.provider_transaction_id, order);
    }
    if (order.status !== "refund_review") throw new Error("financial_refund_state_invalid");
    if (existing && existing.status !== "failed") throw new Error("financial_refund_state_conflict");

    const { data: refund, error: refundError } = await this.db
      .from("refunds")
      .upsert({
        amount_cents: payment.amount_cents,
        order_id: orderId,
        payment_id: payment.id,
        platform_refund_no: platformRefundNo,
        provider_refund_id: null,
        reason,
        status: "processing",
      }, { onConflict: "platform_refund_no" })
      .select()
      .single();
    if (refundError) throw new Error(refundError.message);

    const { data: updatedOrder, error: updateError } = await this.db
      .from("orders")
      .update({ status: "refunding" })
      .eq("id", orderId)
      .eq("status", "refund_review")
      .select("id")
      .maybeSingle();
    if (updateError) throw new Error(updateError.message);
    if (!updatedOrder) throw new Error("financial_refund_state_conflict");
    await this.history(orderId, "refund_review", "refunding", adminId, reason);
    await this.audit(adminId, "refund.started", orderId, {
      amountCents: payment.amount_cents,
      reason,
      refundId: refund.id,
    });
    return providerCall(refund.id, payment.amount_cents, platformRefundNo, payment.provider_transaction_id, order);
  }

  async finalizeFullRefund(
    adminId: string,
    refundId: string,
    outcome: FinalizeRefundOutcome,
  ) {
    await this.requireAdmin(adminId);
    const { data: refund, error: refundError } = await this.db
      .from("refunds")
      .select("id,order_id,reason,status")
      .eq("id", refundId)
      .single();
    if (refundError) throw new Error(refundError.message);
    const { data: order, error: orderError } = await this.db
      .from("orders")
      .select("id,status,customer_id,developer_id")
      .eq("id", refund.order_id)
      .single();
    if (orderError) throw new Error(orderError.message);
    const target = outcome.succeeded
      ? { action: "refund.succeeded", order: "refunded" as const, refund: "succeeded" as const }
      : { action: "refund.failed", order: "refund_review" as const, refund: "failed" as const };
    if (refund.status === target.refund && order.status === target.order) {
      return result(order, refundId, target.order, target.refund);
    }
    if (refund.status !== "processing" || order.status !== "refunding") {
      throw new Error("financial_refund_finalize_conflict");
    }

    const { error: refundUpdateError } = await this.db
      .from("refunds")
      .update({ provider_refund_id: outcome.providerRefundId, status: target.refund })
      .eq("id", refundId);
    if (refundUpdateError) throw new Error(refundUpdateError.message);
    const { data: updatedOrder, error: orderUpdateError } = await this.db
      .from("orders")
      .update({ status: target.order })
      .eq("id", order.id)
      .eq("status", "refunding")
      .select("id,status,customer_id,developer_id")
      .maybeSingle();
    if (orderUpdateError) throw new Error(orderUpdateError.message);
    if (!updatedOrder) throw new Error("financial_refund_finalize_conflict");
    const reason = refund.reason ?? "historical full refund";
    await this.history(
      order.id,
      "refunding",
      target.order,
      adminId,
      outcome.succeeded ? reason : `退款失败：${reason}`,
    );
    await this.audit(adminId, target.action, order.id, {
      providerRefundId: outcome.providerRefundId,
      reason,
      refundId,
    });
    return result(updatedOrder, refundId, target.order, target.refund);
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
    if (!role || !profile) throw new Error("financial_admin_forbidden");
  }

  private async history(orderId: string, from: string, to: string, actorId: string, reason: string) {
    const { error } = await this.db.from("order_status_history").insert({
      actor_id: actorId,
      from_status: from as Database["public"]["Enums"]["order_status"],
      order_id: orderId,
      reason,
      to_status: to as Database["public"]["Enums"]["order_status"],
    });
    if (error) throw new Error(error.message);
  }

  private async audit(adminId: string, action: string, orderId: string, metadata: Record<string, unknown>) {
    const { error } = await this.db.from("audit_logs").insert({
      action,
      actor_id: adminId,
      entity_id: orderId,
      entity_type: "refund",
      metadata: metadata as Json,
    });
    if (error) throw new Error(error.message);
  }
}

function providerCall(
  refundId: string,
  amountCents: number,
  platformRefundNo: string,
  providerPaymentId: string,
  order: { customer_id: string; developer_id: string },
) {
  return {
    amountCents,
    customerId: order.customer_id,
    developerId: order.developer_id,
    kind: "call_provider" as const,
    platformRefundNo,
    providerPaymentId,
    refundId,
  };
}

function result(
  order: { customer_id: string; developer_id: string; id: string },
  refundId: string,
  orderStatus: "refunded" | "refund_review",
  refundStatus: "succeeded" | "failed",
) {
  return {
    customerId: order.customer_id,
    developerId: order.developer_id,
    orderId: order.id,
    orderStatus,
    refundId,
    refundStatus,
  };
}
