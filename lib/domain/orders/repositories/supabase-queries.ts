import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/types";
import type { OrderRepository } from "@/lib/domain/orders/repository";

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
      "id, amount_cents, status, customer_id, developer_id, created_at, demands(title)",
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
    .select("id, amount_cents, status, customer_id, developer_id, created_at")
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
  private async canAccess(actorId: string, orderId: string) { return Boolean(await getOrderForParticipant(this.db, actorId, orderId)); }
}
