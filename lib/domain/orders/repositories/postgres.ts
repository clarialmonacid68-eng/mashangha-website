import type { PoolClient, QueryResult, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import { withTransaction } from "@/lib/db/postgres/transaction";
import { runOrderOperation } from "@/lib/domain/orders/errors";
import type { AdminOrder, OrderAttachment, OrderDelivery, OrderDeliveryInput, OrderMessage, OrderMessageInput, OrderPaymentSummary, OrderRepository, OrderReview, OrderReviewInput, OrderRow, ParticipantOrder } from "@/lib/domain/orders/repository";

type Executor = { query<Row extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<Row>> };
type Database = Executor & { connect(): Promise<Pick<PoolClient, "query" | "release">> };
const participant = "(participant.customer_id=$1 or participant.developer_id=$1)";
type LockedOrder = OrderRow & QueryResultRow;

export class PostgresOrderRepository implements OrderRepository {
  constructor(private readonly db: Database = getPostgresPool()) {}
  listParticipantOrders(actorId: string) { return this.rows<ParticipantOrder>("order_list", `select participant.id,participant.amount_cents,participant.status,participant.customer_id,participant.developer_id,participant.created_at,participant.is_frozen,json_build_object('title',d.title) as demands from public.orders participant join public.demands d on d.id=participant.demand_id where ${participant} order by participant.created_at desc`, [actorId]); }
  getParticipantOrder(actorId: string, orderId: string) { return this.one<ParticipantOrder>("order_detail", `select participant.id,participant.amount_cents,participant.status,participant.customer_id,participant.developer_id,participant.created_at,participant.is_frozen from public.orders participant where ${participant} and participant.id=$2 limit 1`, [actorId, orderId]); }
  getPaymentSummary(customerId: string, orderId: string) { return this.one<OrderPaymentSummary>("order_payment_summary", "select participant.id,participant.amount_cents,participant.status,participant.customer_id,participant.developer_id from public.orders participant where participant.customer_id=$1 and participant.id=$2 limit 1", [customerId, orderId]); }
  listMessages(actorId: string, orderId: string) { return this.rows<OrderMessage>("order_messages", `select child.id,child.body,child.sender_id,child.created_at from public.order_messages child join public.orders participant on participant.id=child.order_id where ${participant} and participant.id=$2 order by child.created_at asc`, [actorId, orderId]); }
  listAttachments(actorId: string, orderId: string) { return this.rows<OrderAttachment>("order_attachments", `select child.id,child.file_name,child.storage_path,child.message_id,child.uploader_id,child.created_at from public.order_attachments child join public.orders participant on participant.id=child.order_id where ${participant} and participant.id=$2 order by child.created_at asc`, [actorId, orderId]); }
  listDeliveries(actorId: string, orderId: string) { return this.rows<OrderDelivery>("order_deliveries", `select child.id,child.version,child.notes,child.delivery_url,child.is_current,child.created_at from public.deliveries child join public.orders participant on participant.id=child.order_id where ${participant} and participant.id=$2 order by child.version desc`, [actorId, orderId]); }
  getReviewByAuthor(actorId: string, orderId: string) { return this.one<OrderReview>("order_review", `select child.id,child.rating,child.body from public.reviews child join public.orders participant on participant.id=child.order_id where ${participant} and participant.id=$2 and child.author_id=$1 limit 1`, [actorId, orderId]); }
  listAdmin(adminId: string) { return runOrderOperation("order_admin_list", async () => { await requireAdmin(this.db, adminId); const result = await this.db.query<AdminOrder & QueryResultRow>("select id,status,amount_cents,customer_id,developer_id,paid_at,is_frozen,created_at from public.orders order by created_at desc limit 50"); return result.rows.map((row) => ({ ...row, amount_cents: money(row.amount_cents) })); }); }
  setAdminFrozen(adminId: string, orderId: string, frozen: boolean, note: string) { return runOrderOperation("order_admin_freeze", () => withTransaction(this.db, async (client) => { await requireAdmin(client, adminId, true); await lockOrder(client, orderId); await client.query("update public.orders set is_frozen=$2 where id=$1", [orderId, frozen]); await client.query("insert into public.audit_logs (actor_id,action,entity_type,entity_id,metadata) values ($1,$2,$3,$4,$5::jsonb)", [adminId, frozen ? "order.freeze" : "order.unfreeze", "order", orderId, JSON.stringify({ note })]); })); }
  createMessage(actorId: string, orderId: string, input: OrderMessageInput) {
    return runOrderOperation("order_message_create", () => withTransaction(this.db, async (client) => {
      const order = await lockParticipantOrder(client, actorId, orderId);
      const result = await client.query<OrderMessage & QueryResultRow>("insert into public.order_messages (order_id,sender_id,body) values ($1,$2,$3) returning id,body,sender_id,created_at", [orderId, actorId, input.body]);
      const message = result.rows[0]; if (!message) throw new Error("order_repository_failed");
      await insertAttachments(client, orderId, actorId, message.id, input.attachments ?? []);
      return { message, recipientId: order.customer_id === actorId ? order.developer_id : order.customer_id };
    }));
  }
  submitDelivery(actorId: string, orderId: string, input: OrderDeliveryInput) {
    return runOrderOperation("order_delivery_submit", () => withTransaction(this.db, async (client) => {
      await requireActor(client, actorId); const order = await lockOrder(client, orderId);
      if (order.is_frozen) throw new Error("order_frozen");
      if (order.developer_id !== actorId) throw new Error("order_delivery_forbidden");
      if (order.status !== "in_progress") throw new Error("order_delivery_state_invalid");
      const version = Number((await client.query<{ version: string }>("select (coalesce(max(version),0)+1)::text as version from public.deliveries where order_id=$1", [orderId])).rows[0]?.version);
      await client.query("update public.deliveries set is_current=false where order_id=$1 and is_current", [orderId]);
      const result = await client.query<OrderDelivery & QueryResultRow>("insert into public.deliveries (order_id,developer_id,version,notes,delivery_url,is_current) values ($1,$2,$3,$4,$5,true) returning id,version,notes,delivery_url,is_current,created_at", [orderId, actorId, version, input.notes, input.deliveryUrl ?? null]);
      const delivery = result.rows[0]; if (!delivery) throw new Error("order_repository_failed");
      await insertAttachments(client, orderId, actorId, null, input.attachments ?? []);
      await client.query("update public.orders set status='delivered',version=version+1 where id=$1", [orderId]);
      await history(client, orderId, "in_progress", "delivered", actorId, "developer submitted delivery");
      return { customerId: order.customer_id, delivery };
    }));
  }
  acceptDelivery(actorId: string, orderId: string) { return this.transition(actorId, orderId, "delivered", "accepted", "customer accepted delivery", true); }
  rejectDelivery(actorId: string, orderId: string, reason: string) { return this.transition(actorId, orderId, "delivered", "in_progress", reason, true); }
  createReview(actorId: string, orderId: string, input: OrderReviewInput) {
    return runOrderOperation("order_review_create", () => withTransaction(this.db, async (client) => {
      await requireActor(client, actorId); const order = await lockOrder(client, orderId);
      if (order.is_frozen) throw new Error("order_frozen");
      if (order.status !== "completed") throw new Error("order_review_state_invalid");
      const subject = order.customer_id === actorId ? order.developer_id : order.developer_id === actorId ? order.customer_id : null;
      if (!subject) throw new Error("order_access_forbidden");
      const result = await client.query<OrderReview & QueryResultRow>("insert into public.reviews (order_id,author_id,subject_id,rating,body,is_public) values ($1,$2,$3,$4,$5,$6) returning id,rating,body", [orderId, actorId, subject, input.rating, input.body ?? null, input.isPublic ?? true]);
      if (!result.rows[0]) throw new Error("order_repository_failed"); return result.rows[0];
    }));
  }
  private transition(actorId: string, orderId: string, from: string, to: string, reason: string, customerOnly: boolean) {
    return runOrderOperation(`order_${to}`, () => withTransaction(this.db, async (client) => {
      await requireActor(client, actorId); const order = await lockOrder(client, orderId);
      if (order.is_frozen) throw new Error("order_frozen");
      if (customerOnly && order.customer_id !== actorId) throw new Error("order_transition_forbidden");
      if (order.status !== from) throw new Error("order_transition_state_invalid");
      const accepted = to === "accepted" ? ",accepted_at=now()" : "";
      const result = await client.query<LockedOrder>(`update public.orders set status=$2,version=version+1${accepted} where id=$1 returning *`, [orderId, to]);
      await history(client, orderId, from, to, actorId, reason); return result.rows[0]!;
    }));
  }
  private rows<Row extends QueryResultRow>(operation: string, sql: string, values: unknown[]) { return runOrderOperation(operation, async () => (await this.db.query<Row>(sql, values)).rows); }
  private one<Row extends QueryResultRow>(operation: string, sql: string, values: unknown[]) { return runOrderOperation(operation, async () => (await this.db.query<Row>(sql, values)).rows[0] ?? null); }
}

async function requireActor(client: Executor, actorId: string) { if (!(await client.query("select id from public.profiles where id=$1 and not is_suspended", [actorId])).rows[0]) throw new Error("order_actor_unavailable"); }
async function requireAdmin(client: Executor, adminId: string, lock = false) { if (!(await client.query(`select admin_profile.id from public.profiles admin_profile join public.user_roles admin_role on admin_role.user_id=admin_profile.id and admin_role.role='admin' where admin_profile.id=$1 and not admin_profile.is_suspended ${lock ? "for update of admin_profile" : ""}`, [adminId])).rows[0]) throw new Error("order_admin_forbidden"); }
async function lockOrder(client: Executor, orderId: string) { const order = (await client.query<LockedOrder>("select * from public.orders where id=$1 for update", [orderId])).rows[0]; if (!order) throw new Error("order_not_found"); return order; }
async function lockParticipantOrder(client: Executor, actorId: string, orderId: string) { const order = await lockOrder(client, orderId); if (order.customer_id !== actorId && order.developer_id !== actorId) throw new Error("order_access_forbidden"); if (order.is_frozen) throw new Error("order_frozen"); return order; }
async function history(client: Executor, orderId: string, from: string, to: string, actorId: string, reason: string) { await client.query("insert into public.order_status_history (order_id,from_status,to_status,actor_id,reason) values ($1,$2,$3,$4,$5)", [orderId, from, to, actorId, reason]); }
async function insertAttachments(client: Executor, orderId: string, actorId: string, messageId: string | null, attachments: OrderMessageInput["attachments"]) { if (!attachments?.length) return; await client.query("insert into public.order_attachments (order_id,message_id,uploader_id,storage_path,file_name,content_type,size_bytes) select $1,$2,$3,item.storage_path,item.file_name,item.content_type,item.size_bytes from jsonb_to_recordset($4::jsonb) item(storage_path text,file_name text,content_type text,size_bytes bigint)", [orderId, messageId, actorId, JSON.stringify(attachments.map((item) => ({ storage_path: item.storagePath, file_name: item.fileName.trim(), content_type: item.contentType ?? null, size_bytes: item.sizeBytes })))]); }
function money(value: number | string) { const amount = Number(value); if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("order_amount_invalid"); return amount; }
