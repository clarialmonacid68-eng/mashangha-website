import { createServiceClient } from "@/lib/auth/server";
import type { Database } from "@/lib/db/types";
import { SupabaseOrderRepository } from "@/lib/domain/orders/repositories/supabase-queries";
import { PostgresOrderRepository } from "@/lib/domain/orders/repositories/postgres";

type Tables = Database["public"]["Tables"];
export type OrderRow = Tables["orders"]["Row"];
export type ParticipantOrder = Pick<OrderRow, "id" | "amount_cents" | "status" | "customer_id" | "developer_id" | "created_at"> & { demands?: { title: string | null } | null };
export type OrderPaymentSummary = Pick<OrderRow, "id" | "amount_cents" | "status" | "customer_id" | "developer_id">;
export type OrderMessage = Pick<Tables["order_messages"]["Row"], "id" | "body" | "sender_id" | "created_at">;
export type OrderAttachment = Pick<Tables["order_attachments"]["Row"], "id" | "file_name" | "storage_path" | "message_id" | "uploader_id" | "created_at">;
export type OrderDelivery = Pick<Tables["deliveries"]["Row"], "id" | "version" | "notes" | "delivery_url" | "is_current" | "created_at">;
export type OrderReview = Pick<Tables["reviews"]["Row"], "id" | "rating" | "body">;

export type OrderRepository = {
  getParticipantOrder(actorId: string, orderId: string): Promise<ParticipantOrder | null>;
  getPaymentSummary(customerId: string, orderId: string): Promise<OrderPaymentSummary | null>;
  getReviewByAuthor(actorId: string, orderId: string): Promise<OrderReview | null>;
  listAttachments(actorId: string, orderId: string): Promise<OrderAttachment[]>;
  listDeliveries(actorId: string, orderId: string): Promise<OrderDelivery[]>;
  listMessages(actorId: string, orderId: string): Promise<OrderMessage[]>;
  listParticipantOrders(actorId: string): Promise<ParticipantOrder[]>;
};

let repository: OrderRepository | null = null;
export function getOrderRepository(): OrderRepository {
  if (repository) return repository;
  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");
  if (backend === "supabase") {
    repository = new SupabaseOrderRepository(createServiceClient());
    return repository;
  }
  if (backend === "postgres") {
    if (process.env.NODE_ENV === "production") throw new Error("postgres_business_not_ready_for_production");
    repository = new PostgresOrderRepository();
    return repository;
  }
  throw new Error("data_backend_invalid");
}
