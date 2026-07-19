import type { PoolClient, QueryResult, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import { withTransaction } from "@/lib/db/postgres/transaction";
import { runDisputeOperation } from "@/lib/domain/disputes/errors";
import type {
  AdminDispute,
  DisputeDecision,
  DisputeDetail,
  DisputeEvidence,
  DisputeRepository,
  DisputeRow,
  OpenOrderDisputeInput,
  ResolvedDispute,
} from "@/lib/domain/disputes/repository";
import type { Database as Schema } from "@/lib/db/types";

type Executor = {
  query<Row extends QueryResultRow = QueryResultRow>(
    sql: string,
    values?: unknown[],
  ): Promise<QueryResult<Row>>;
};
type Database = Executor & {
  connect(): Promise<Pick<PoolClient, "query" | "release">>;
};
type OrderRow = Schema["public"]["Tables"]["orders"]["Row"] & QueryResultRow;
type LockedDispute = DisputeRow & QueryResultRow;

const participant = "(participant.customer_id=$1 or participant.developer_id=$1)";
const resolutions = {
  accept: { action: "dispute.resolve_accept", dispute: "resolved_accept", order: "accepted" },
  continue: { action: "dispute.resolve_continue", dispute: "resolved_continue", order: "in_progress" },
  refund: { action: "dispute.resolve_refund", dispute: "resolved_refund", order: "refund_review" },
} as const;

export class PostgresDisputeRepository implements DisputeRepository {
  constructor(private readonly db: Database = getPostgresPool()) {}

  getParticipantDetail(actorId: string, disputeId: string) {
    return this.one<DisputeDetail & QueryResultRow>(
      "dispute_detail",
      `select dispute.id,dispute.order_id,dispute.opened_by,dispute.reason,dispute.requested_resolution,dispute.status,dispute.resolution_notes,dispute.created_at from public.disputes dispute join public.orders participant on participant.id=dispute.order_id where ${participant} and dispute.id=$2 limit 1`,
      [actorId, disputeId],
    );
  }

  getAuthorizedEvidence(actorId: string, disputeId: string, storagePath: string) {
    return this.one<DisputeEvidence & QueryResultRow>(
      "dispute_evidence_access",
      `select evidence.id,evidence.storage_path,evidence.description,evidence.submitted_by,evidence.created_at
       from public.dispute_evidence evidence
       join public.disputes dispute on dispute.id=evidence.dispute_id
       join public.orders participant on participant.id=dispute.order_id
       join public.profiles actor on actor.id=$1 and not actor.is_suspended
       left join public.user_roles admin_role on admin_role.user_id=actor.id and admin_role.role='admin'
       where evidence.dispute_id=$2
         and evidence.storage_path=$3
         and (${participant} or admin_role.user_id is not null)
       limit 1`,
      [actorId, disputeId, storagePath],
    );
  }

  listParticipantEvidence(actorId: string, disputeId: string) {
    return this.rows<DisputeEvidence & QueryResultRow>(
      "dispute_evidence",
      `select evidence.id,evidence.storage_path,evidence.description,evidence.submitted_by,evidence.created_at from public.dispute_evidence evidence join public.disputes dispute on dispute.id=evidence.dispute_id join public.orders participant on participant.id=dispute.order_id where ${participant} and dispute.id=$2 order by evidence.created_at asc`,
      [actorId, disputeId],
    );
  }

  listAdminDisputes(adminId: string) {
    return this.rows<AdminDispute & QueryResultRow>(
      "admin_disputes",
      "select dispute.id,dispute.order_id,dispute.opened_by,dispute.reason,dispute.requested_resolution,dispute.status,dispute.resolution_notes,dispute.created_at from public.disputes dispute join public.profiles admin_profile on admin_profile.id=$1 join public.user_roles admin_role on admin_role.user_id=admin_profile.id and admin_role.role='admin' where not admin_profile.is_suspended order by dispute.created_at desc limit 50",
      [adminId],
    );
  }

  open(actorId: string, orderId: string, input: OpenOrderDisputeInput) {
    return runDisputeOperation("dispute_open", () => withTransaction(this.db, async (client) => {
      await requireActor(client, actorId);
      const order = await lockOrder(client, orderId);
      if (order.is_frozen) throw new Error("dispute_order_frozen");
      if (order.customer_id !== actorId && order.developer_id !== actorId) {
        throw new Error("dispute_access_forbidden");
      }
      if (!new Set(["in_progress", "delivered", "accepted"]).has(order.status)) {
        throw new Error("dispute_open_state_invalid");
      }

      const result = await client.query<LockedDispute>(
        "insert into public.disputes (order_id,opened_by,reason,requested_resolution) values ($1,$2,$3,$4) returning *",
        [orderId, actorId, input.reason, input.requestedResolution],
      );
      const dispute = result.rows[0];
      if (!dispute) throw new Error("dispute_repository_failed");
      await client.query(
        "update public.orders set status='disputed',version=version+1 where id=$1",
        [orderId],
      );
      await insertHistory(client, orderId, order.status, "disputed", actorId, input.reason);
      return dispute;
    }));
  }

  resolve(
    adminId: string,
    disputeId: string,
    decision: DisputeDecision,
    notes: string,
  ): Promise<ResolvedDispute> {
    return runDisputeOperation("dispute_resolve", () => withTransaction(this.db, async (client) => {
      await requireAdmin(client, adminId);
      const dispute = await lockDispute(client, disputeId);
      if (dispute.status !== "open" && dispute.status !== "investigating") {
        throw new Error("dispute_already_resolved");
      }
      const order = await lockOrder(client, dispute.order_id);
      if (order.status !== "disputed") throw new Error("dispute_order_state_invalid");

      const mapping = resolutions[decision];
      const acceptedAt = decision === "accept" ? ",accepted_at=now()" : "";
      const orderResult = await client.query<OrderRow>(
        `update public.orders set status=$2,version=version+1${acceptedAt} where id=$1 returning *`,
        [order.id, mapping.order],
      );
      const updatedOrder = orderResult.rows[0];
      if (!updatedOrder) throw new Error("dispute_repository_failed");

      const disputeResult = await client.query<LockedDispute>(
        "update public.disputes set status=$2,resolution_notes=$3,resolved_by=$4,resolved_at=now() where id=$1 returning *",
        [disputeId, mapping.dispute, notes, adminId],
      );
      const updatedDispute = disputeResult.rows[0];
      if (!updatedDispute) throw new Error("dispute_repository_failed");

      await insertHistory(client, order.id, "disputed", mapping.order, adminId, notes);
      await client.query(
        "insert into public.audit_logs (actor_id,action,entity_type,entity_id,metadata) values ($1,$2,'dispute',$3,$4::jsonb)",
        [adminId, mapping.action, disputeId, JSON.stringify({ notes, orderId: order.id })],
      );
      return {
        customerId: updatedOrder.customer_id,
        developerId: updatedOrder.developer_id,
        dispute: updatedDispute,
        order: updatedOrder,
      };
    }));
  }

  private rows<Row extends QueryResultRow>(operation: string, sql: string, values: unknown[]) {
    return runDisputeOperation(operation, async () => (await this.db.query<Row>(sql, values)).rows);
  }

  private one<Row extends QueryResultRow>(operation: string, sql: string, values: unknown[]) {
    return runDisputeOperation(operation, async () => (await this.db.query<Row>(sql, values)).rows[0] ?? null);
  }
}

async function requireActor(client: Executor, actorId: string) {
  const result = await client.query(
    "select id from public.profiles where id=$1 and not is_suspended",
    [actorId],
  );
  if (!result.rows[0]) throw new Error("dispute_actor_unavailable");
}

async function requireAdmin(client: Executor, adminId: string) {
  const result = await client.query(
    "select admin_profile.id from public.profiles admin_profile join public.user_roles admin_role on admin_role.user_id=admin_profile.id and admin_role.role='admin' where admin_profile.id=$1 and not admin_profile.is_suspended",
    [adminId],
  );
  if (!result.rows[0]) throw new Error("dispute_admin_forbidden");
}

async function lockOrder(client: Executor, orderId: string) {
  const result = await client.query<OrderRow>(
    "select * from public.orders where id=$1 for update",
    [orderId],
  );
  const order = result.rows[0];
  if (!order) throw new Error("dispute_order_not_found");
  return order;
}

async function lockDispute(client: Executor, disputeId: string) {
  const result = await client.query<LockedDispute>(
    "select * from public.disputes where id=$1 for update",
    [disputeId],
  );
  const dispute = result.rows[0];
  if (!dispute) throw new Error("dispute_not_found");
  return dispute;
}

async function insertHistory(
  client: Executor,
  orderId: string,
  from: string,
  to: string,
  actorId: string,
  reason: string,
) {
  await client.query(
    "insert into public.order_status_history (order_id,from_status,to_status,actor_id,reason) values ($1,$2,$3,$4,$5)",
    [orderId, from, to, actorId, reason],
  );
}
