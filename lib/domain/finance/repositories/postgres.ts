import type { PoolClient, QueryResult, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import { withTransaction } from "@/lib/db/postgres/transaction";
import { runFinancialOperation } from "@/lib/domain/finance/errors";
import type {
  FinalizeRefundOutcome,
  FinancialRepository,
} from "@/lib/domain/finance/repository";

type Executor = {
  query<Row extends QueryResultRow = QueryResultRow>(
    sql: string,
    values?: unknown[],
  ): Promise<QueryResult<Row>>;
};
type Database = Executor & {
  connect(): Promise<Pick<PoolClient, "query" | "release">>;
};
type OrderRecord = QueryResultRow & {
  customer_id: string;
  developer_id: string;
  id: string;
  is_frozen?: boolean;
  status: string;
};
type PaymentRecord = QueryResultRow & {
  amount_cents: number | string;
  id: string;
  provider_transaction_id: string | null;
};
type RefundRecord = QueryResultRow & {
  id: string;
  order_id: string;
  platform_refund_no?: string;
  provider_refund_id?: string | null;
  reason?: string;
  status: string;
};

export class PostgresFinancialRepository implements FinancialRepository {
  constructor(private readonly db: Database = getPostgresPool()) {}

  completeAcceptedWithoutSettlement(actorId: string, orderId: string) {
    return runFinancialOperation("financial_complete_without_settlement", () =>
      withTransaction(this.db, async (client) => {
        await requireActor(client, actorId);
        const order = await lockOrder(client, orderId);
        if (order.customer_id !== actorId) throw new Error("financial_completion_forbidden");
        if (order.is_frozen) throw new Error("financial_order_frozen");
        if (order.status !== "accepted") throw new Error("financial_completion_state_invalid");

        const result = await client.query<OrderRecord>(
          "update public.orders set status='completed',completed_at=now(),version=version+1 where id=$1 returning *",
          [orderId],
        );
        const completed = result.rows[0];
        if (!completed) throw new Error("financial_repository_failed");
        await history(
          client,
          orderId,
          "accepted",
          "completed",
          actorId,
          "completed without platform settlement",
        );
        return {
          customerId: completed.customer_id,
          developerId: completed.developer_id,
          order: completed as never,
        };
      }),
    );
  }

  prepareFullRefund(adminId: string, orderId: string, reason: string) {
    return runFinancialOperation("financial_refund_prepare", () =>
      withTransaction(this.db, async (client) => {
        await requireAdmin(client, adminId);
        const order = await lockOrder(client, orderId);
        const payment = (
          await client.query<PaymentRecord>(
            "select id,amount_cents,provider_transaction_id from public.payments where order_id=$1 and status='succeeded' order by created_at desc limit 1 for update",
            [orderId],
          )
        ).rows[0];
        if (!payment?.provider_transaction_id) throw new Error("financial_successful_payment_missing");
        const amountCents = money(payment.amount_cents);

        const share = (
          await client.query<{ status: string } & QueryResultRow>(
            "select status from public.profit_shares where order_id=$1 for update",
            [orderId],
          )
        ).rows[0];
        if (share?.status === "succeeded") throw new Error("financial_share_already_succeeded");

        const platformRefundNo = `mock-refund-${orderId}`;
        const existing = (
          await client.query<RefundRecord>(
            "select * from public.refunds where platform_refund_no=$1 for update",
            [platformRefundNo],
          )
        ).rows[0];

        if (existing?.status === "succeeded") {
          if (order.status !== "refunded") throw new Error("financial_refund_state_conflict");
          return {
            customerId: order.customer_id,
            developerId: order.developer_id,
            kind: "already_succeeded" as const,
            orderId,
            refundId: existing.id,
          };
        }
        if (existing?.status === "processing") {
          if (order.status !== "refunding") throw new Error("financial_refund_state_conflict");
          return providerCall(existing.id, amountCents, platformRefundNo, payment.provider_transaction_id, order);
        }
        if (order.status !== "refund_review") throw new Error("financial_refund_state_invalid");

        let refund: RefundRecord | undefined;
        if (existing?.status === "failed") {
          refund = (
            await client.query<RefundRecord>(
              "update public.refunds set status='processing',provider_refund_id=null,reason=$2 where id=$1 returning *",
              [existing.id, reason],
            )
          ).rows[0];
        } else if (!existing) {
          refund = (
            await client.query<RefundRecord>(
              "insert into public.refunds (order_id,payment_id,platform_refund_no,amount_cents,reason,status) values ($1,$2,$3,$4,$5,'processing') returning *",
              [orderId, payment.id, platformRefundNo, amountCents, reason],
            )
          ).rows[0];
        } else {
          throw new Error("financial_refund_state_conflict");
        }
        if (!refund) throw new Error("financial_repository_failed");

        await client.query(
          "update public.orders set status='refunding',version=version+1 where id=$1",
          [orderId],
        );
        await history(client, orderId, "refund_review", "refunding", adminId, reason);
        await audit(client, adminId, "refund.started", orderId, {
          amountCents,
          reason,
          refundId: refund.id,
        });
        return providerCall(
          refund.id,
          amountCents,
          platformRefundNo,
          payment.provider_transaction_id,
          order,
        );
      }),
    );
  }

  finalizeFullRefund(adminId: string, refundId: string, outcome: FinalizeRefundOutcome) {
    return runFinancialOperation("financial_refund_finalize", () =>
      withTransaction(this.db, async (client) => {
        await requireAdmin(client, adminId);
        const refund = (
          await client.query<RefundRecord>(
            "select * from public.refunds where id=$1 for update",
            [refundId],
          )
        ).rows[0];
        if (!refund) throw new Error("financial_refund_not_found");
        const order = await lockOrder(client, refund.order_id);
        const target = outcome.succeeded
          ? { action: "refund.succeeded", order: "refunded", refund: "succeeded" } as const
          : { action: "refund.failed", order: "refund_review", refund: "failed" } as const;

        if (refund.status === target.refund && order.status === target.order) {
          return finalizeResult(order, refundId, target.order, target.refund);
        }
        if (refund.status !== "processing" || order.status !== "refunding") {
          throw new Error("financial_refund_finalize_conflict");
        }

        const refundResult = await client.query<RefundRecord>(
          "update public.refunds set status=$2,provider_refund_id=$3 where id=$1 returning *",
          [refundId, target.refund, outcome.providerRefundId],
        );
        if (!refundResult.rows[0]) throw new Error("financial_repository_failed");
        const orderResult = await client.query<OrderRecord>(
          "update public.orders set status=$2,version=version+1 where id=$1 returning *",
          [order.id, target.order],
        );
        const updatedOrder = orderResult.rows[0];
        if (!updatedOrder) throw new Error("financial_repository_failed");
        const reason = refund.reason ?? "historical full refund";
        await history(
          client,
          order.id,
          "refunding",
          target.order,
          adminId,
          outcome.succeeded ? reason : `退款失败：${reason}`,
        );
        await audit(client, adminId, target.action, order.id, {
          providerRefundId: outcome.providerRefundId,
          reason,
          refundId,
        });
        return finalizeResult(updatedOrder, refundId, target.order, target.refund);
      }),
    );
  }
}

function providerCall(
  refundId: string,
  amountCents: number,
  platformRefundNo: string,
  providerPaymentId: string,
  order: OrderRecord,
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

function finalizeResult(
  order: OrderRecord,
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

function money(value: number | string) {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error("financial_payment_amount_invalid");
  }
  return amount;
}

async function requireActor(client: Executor, actorId: string) {
  const result = await client.query(
    "select id from public.profiles where id=$1 and not is_suspended",
    [actorId],
  );
  if (!result.rows[0]) throw new Error("financial_actor_unavailable");
}

async function requireAdmin(client: Executor, adminId: string) {
  const result = await client.query(
    "select admin_profile.id from public.profiles admin_profile join public.user_roles admin_role on admin_role.user_id=admin_profile.id and admin_role.role='admin' where admin_profile.id=$1 and not admin_profile.is_suspended",
    [adminId],
  );
  if (!result.rows[0]) throw new Error("financial_admin_forbidden");
}

async function lockOrder(client: Executor, orderId: string) {
  const result = await client.query<OrderRecord>(
    "select * from public.orders where id=$1 for update",
    [orderId],
  );
  const order = result.rows[0];
  if (!order) throw new Error("financial_order_not_found");
  return order;
}

async function history(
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

async function audit(
  client: Executor,
  actorId: string,
  action: string,
  entityId: string,
  metadata: Record<string, unknown>,
) {
  await client.query(
    "insert into public.audit_logs (actor_id,action,entity_type,entity_id,metadata) values ($1,$2,'refund',$3,$4::jsonb)",
    [actorId, action, entityId, JSON.stringify(metadata)],
  );
}
