import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database, Json } from "@/lib/db/types";
import type { OrderDeliveryInput, OrderMessageInput, OrderRepository, OrderReviewInput } from "@/lib/domain/orders/repository";

/**
 * Read-only queries for order workspace pages. They run with the service
 * client, so every participant-facing entrypoint must apply an explicit actor
 * filter before returning data.
 */

type Service = SupabaseClient<Database>;

/**
 * Orders the current actor participates in (customer or developer). Includes
 * the demand title for the list display.
 */
export async function listParticipantOrders(service: Service, actorId: string) {
  const { data, error } = await service
    .from("orders")
    .select(
      "id, amount_cents, status, customer_id, developer_id, created_at, is_frozen, demands(title)",
    )
    .or(`customer_id.eq.${actorId},developer_id.eq.${actorId}`)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function getOrderForParticipant(
  service: Service,
  actorId: string,
  orderId: string,
) {
  const { data, error } = await service
    .from("orders")
    .select("id, amount_cents, status, customer_id, developer_id, created_at, is_frozen")
    .eq("id", orderId)
    .or(`customer_id.eq.${actorId},developer_id.eq.${actorId}`)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function getOrderPaymentSummaryForCustomer(
  service: Service,
  orderId: string,
  customerId: string,
) {
  const { data, error } = await service
    .from("orders")
    .select("id, amount_cents, status, developer_id, customer_id")
    .eq("id", orderId)
    .single();

  if (error || !data) {
    return null;
  }

  if (data.customer_id !== customerId) {
    return null;
  }

  return data;
}

export async function listOrderMessages(service: Service, orderId: string) {
  const { data, error } = await service
    .from("order_messages")
    .select("id, body, sender_id, created_at")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listOrderAttachments(service: Service, orderId: string) {
  const { data, error } = await service
    .from("order_attachments")
    .select("id, file_name, storage_path, message_id, uploader_id, created_at")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listOrderDeliveries(service: Service, orderId: string) {
  const { data, error } = await service
    .from("deliveries")
    .select("id, version, notes, delivery_url, is_current, created_at")
    .eq("order_id", orderId)
    .order("version", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function getOrderReviewByAuthor(
  service: Service,
  orderId: string,
  authorId: string,
) {
  const { data, error } = await service
    .from("reviews")
    .select("id, rating, body")
    .eq("order_id", orderId)
    .eq("author_id", authorId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export class SupabaseOrderRepository implements OrderRepository {
  constructor(private readonly db: Service) {}
  listParticipantOrders(actorId: string) { return listParticipantOrders(this.db, actorId); }
  getParticipantOrder(actorId: string, orderId: string) { return getOrderForParticipant(this.db, actorId, orderId); }
  getPaymentSummary(customerId: string, orderId: string) { return getOrderPaymentSummaryForCustomer(this.db, orderId, customerId); }
  async listMessages(actorId: string, orderId: string) { return (await this.canAccess(actorId, orderId)) ? listOrderMessages(this.db, orderId) : []; }
  async listAttachments(actorId: string, orderId: string) { return (await this.canAccess(actorId, orderId)) ? listOrderAttachments(this.db, orderId) : []; }
  async listDeliveries(actorId: string, orderId: string) { return (await this.canAccess(actorId, orderId)) ? listOrderDeliveries(this.db, orderId) : []; }
  async getReviewByAuthor(actorId: string, orderId: string) { return (await this.canAccess(actorId, orderId)) ? getOrderReviewByAuthor(this.db, orderId, actorId) : null; }
  async listAdmin(adminId: string) {
    await requireAdmin(this.db, adminId);
    const { data, error } = await this.db.from("orders").select("id, status, amount_cents, customer_id, developer_id, paid_at, is_frozen, created_at").order("created_at", { ascending: false }).limit(50);
    if (error) throw new Error(error.message);
    return data ?? [];
  }
  async setAdminFrozen(adminId: string, orderId: string, frozen: boolean, note: string) {
    await requireAdmin(this.db, adminId);
    const { error } = await this.db.from("orders").update({ is_frozen: frozen }).eq("id", orderId);
    if (error) throw new Error(error.message);
    const { error: auditError } = await this.db.from("audit_logs").insert({ action: frozen ? "order.freeze" : "order.unfreeze", actor_id: adminId, entity_id: orderId, entity_type: "order", metadata: { note } as Json });
    if (auditError) throw new Error(auditError.message);
  }
  async createMessage(actorId: string, orderId: string, input: OrderMessageInput) {
    const order = await getOrderForParticipant(this.db, actorId, orderId);
    if (!order || order.is_frozen) throw new Error("无权访问该订单");
    const { data: message, error } = await this.db.from("order_messages").insert({ body: input.body, order_id: orderId, sender_id: actorId }).select().single();
    if (error) throw new Error(error.message);
    if (input.attachments?.length) {
      const { error: attachmentError } = await this.db.from("order_attachments").insert(input.attachments.map((item) => ({ content_type: item.contentType ?? null, file_name: item.fileName.trim(), message_id: message.id, order_id: orderId, size_bytes: item.sizeBytes, storage_path: item.storagePath, uploader_id: actorId })));
      if (attachmentError) throw new Error(attachmentError.message);
    }
    return { message, recipientId: order.customer_id === actorId ? order.developer_id : order.customer_id };
  }
  async submitDelivery(actorId: string, orderId: string, input: OrderDeliveryInput) {
    const { data: delivery, error } = await this.db.rpc("submit_order_delivery_as_actor", { delivery_notes: input.notes, delivery_url: input.deliveryUrl ?? undefined, target_actor_id: actorId, target_order_id: orderId });
    if (error) throw new Error(error.message);
    if (input.attachments?.length) {
      const { error: attachmentError } = await this.db.from("order_attachments").insert(input.attachments.map((item) => ({ content_type: item.contentType ?? null, file_name: item.fileName.trim(), message_id: null, order_id: orderId, size_bytes: item.sizeBytes, storage_path: item.storagePath, uploader_id: actorId })));
      if (attachmentError) throw new Error(attachmentError.message);
    }
    const order = await getOrderForParticipant(this.db, actorId, orderId);
    return { customerId: order!.customer_id, delivery };
  }
  async acceptDelivery(actorId: string, orderId: string) { const { data, error } = await this.db.rpc("accept_order_delivery_as_actor", { target_actor_id: actorId, target_order_id: orderId }); if (error) throw new Error(error.message); return data; }
  async rejectDelivery(actorId: string, orderId: string, reason: string) { const { data, error } = await this.db.rpc("reject_order_delivery_as_actor", { rejection_reason: reason, target_actor_id: actorId, target_order_id: orderId }); if (error) throw new Error(error.message); return data; }
  async createReview(actorId: string, orderId: string, input: OrderReviewInput) { const { data, error } = await this.db.rpc("create_order_review_as_actor", { public_review: input.isPublic ?? true, rating_value: input.rating, review_body: input.body ?? undefined, target_actor_id: actorId, target_order_id: orderId }); if (error) throw new Error(error.message); return data; }
  private async canAccess(actorId: string, orderId: string) { return Boolean(await getOrderForParticipant(this.db, actorId, orderId)); }
}

async function requireAdmin(db: Service, adminId: string) {
  const { data, error } = await db.from("user_roles").select("user_id").eq("user_id", adminId).eq("role", "admin").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("order_admin_forbidden");
}
