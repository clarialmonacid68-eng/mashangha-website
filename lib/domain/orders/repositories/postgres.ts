import type { QueryResult, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import { runOrderOperation } from "@/lib/domain/orders/errors";
import type { OrderAttachment, OrderDelivery, OrderMessage, OrderPaymentSummary, OrderRepository, OrderReview, ParticipantOrder } from "@/lib/domain/orders/repository";

type Database = { query<Row extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<Row>> };
const participant = "(participant.customer_id=$1 or participant.developer_id=$1)";

export class PostgresOrderRepository implements OrderRepository {
  constructor(private readonly db: Database = getPostgresPool()) {}
  listParticipantOrders(actorId: string) { return this.rows<ParticipantOrder>("order_list", `select participant.id,participant.amount_cents,participant.status,participant.customer_id,participant.developer_id,participant.created_at,json_build_object('title',d.title) as demands from public.orders participant join public.demands d on d.id=participant.demand_id where ${participant} order by participant.created_at desc`, [actorId]); }
  getParticipantOrder(actorId: string, orderId: string) { return this.one<ParticipantOrder>("order_detail", `select participant.id,participant.amount_cents,participant.status,participant.customer_id,participant.developer_id,participant.created_at from public.orders participant where ${participant} and participant.id=$2 limit 1`, [actorId, orderId]); }
  getPaymentSummary(customerId: string, orderId: string) { return this.one<OrderPaymentSummary>("order_payment_summary", "select participant.id,participant.amount_cents,participant.status,participant.customer_id,participant.developer_id from public.orders participant where participant.customer_id=$1 and participant.id=$2 limit 1", [customerId, orderId]); }
  listMessages(actorId: string, orderId: string) { return this.rows<OrderMessage>("order_messages", `select child.id,child.body,child.sender_id,child.created_at from public.order_messages child join public.orders participant on participant.id=child.order_id where ${participant} and participant.id=$2 order by child.created_at asc`, [actorId, orderId]); }
  listAttachments(actorId: string, orderId: string) { return this.rows<OrderAttachment>("order_attachments", `select child.id,child.file_name,child.storage_path,child.message_id,child.uploader_id,child.created_at from public.order_attachments child join public.orders participant on participant.id=child.order_id where ${participant} and participant.id=$2 order by child.created_at asc`, [actorId, orderId]); }
  listDeliveries(actorId: string, orderId: string) { return this.rows<OrderDelivery>("order_deliveries", `select child.id,child.version,child.notes,child.delivery_url,child.is_current,child.created_at from public.deliveries child join public.orders participant on participant.id=child.order_id where ${participant} and participant.id=$2 order by child.version desc`, [actorId, orderId]); }
  getReviewByAuthor(actorId: string, orderId: string) { return this.one<OrderReview>("order_review", `select child.id,child.rating,child.body from public.reviews child join public.orders participant on participant.id=child.order_id where ${participant} and participant.id=$2 and child.author_id=$1 limit 1`, [actorId, orderId]); }
  private rows<Row extends QueryResultRow>(operation: string, sql: string, values: unknown[]) { return runOrderOperation(operation, async () => (await this.db.query<Row>(sql, values)).rows); }
  private one<Row extends QueryResultRow>(operation: string, sql: string, values: unknown[]) { return runOrderOperation(operation, async () => (await this.db.query<Row>(sql, values)).rows[0] ?? null); }
}
