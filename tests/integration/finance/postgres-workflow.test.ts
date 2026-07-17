// @vitest-environment node
import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PostgresDemandRepository } from "@/lib/domain/demands/repositories/postgres";
import { PostgresDeveloperRepository } from "@/lib/domain/developers/repositories/postgres";
import { PostgresFinancialRepository } from "@/lib/domain/finance/repositories/postgres";
import { completeAcceptedOrderWithoutPlatformSettlementForCustomer } from "@/lib/domain/orders/completion";
import { PostgresQuoteRepository } from "@/lib/domain/quotes/repositories/postgres";
import { executeOrderRefund } from "@/lib/domain/refunds/service";
import { MockPaymentProvider } from "@/lib/payments/mock-provider";

const connectionString = process.env.DOMESTIC_FINANCIAL_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;
if (connectionString) {
  const url = new URL(connectionString);
  const localHosts = new Set(["127.0.0.1", "localhost", "::1"]);
  if (
    !localHosts.has(url.hostname) ||
    url.pathname !== "/mshcode_domestic_financial_test" ||
    url.search
  ) {
    throw new Error("refusing_unsafe_domestic_financial_test_database_url");
  }
}

const pool = connectionString
  ? new Pool({ connectionString, max: 5, ssl: false })
  : undefined;
const demands = pool ? new PostgresDemandRepository(pool as never) : undefined;
const developers = pool ? new PostgresDeveloperRepository(pool as never) : undefined;
const finance = pool ? new PostgresFinancialRepository(pool as never) : undefined;
const quotes = pool ? new PostgresQuoteRepository(pool as never) : undefined;
const identities: string[] = [];
let admin: string;
let customer: string;
let developer: string;
let outsider: string;

async function actor(label: string) {
  const id = randomUUID();
  identities.push(id);
  await pool!.query(
    "select identity_id from public.create_domestic_identity_with_customer_role($1,$2,$3,'active',null,null)",
    [id, `${label}-${id}@example.invalid`, "pbkdf2_sha256$1$synthetic$finance"],
  );
  return id;
}

async function order(label: string, status: string) {
  const demand = await demands!.createDraft(customer, {
    attachments: [],
    budgetMaxCents: 200000,
    budgetMinCents: 100000,
    cooperationMode: "fixed_scope",
    description: `Detailed synthetic financial workflow demand ${label}.`,
    expectedDeliveryDays: 14,
    projectType: "website",
    title: `Synthetic financial ${label}`,
  });
  await demands!.submitForReview(customer, demand.id);
  await demands!.publish(demand.id);
  const quote = await quotes!.create(developer, demand.id, {
    amountCents: 120000,
    deliveryDays: 10,
    expiresAt: "2099-01-01T00:00:00Z",
    proposal: `Detailed synthetic financial proposal ${label}.`,
  });
  const created = await quotes!.selectForOrder(customer, quote.id);
  await pool!.query("update public.orders set status=$2 where id=$1", [created.id, status]);
  return created;
}

async function succeededPayment(orderId: string, suffix: string) {
  const result = await pool!.query<{ id: string }>(
    "insert into public.payments (order_id,provider,platform_payment_no,provider_transaction_id,amount_cents,status,idempotency_key,paid_at) values ($1,'mock',$2,$3,120000,'succeeded',$4,now()) returning id",
    [orderId, `platform-pay-${suffix}`, `provider-pay-${suffix}`, `payment-key-${suffix}`],
  );
  return result.rows[0]!.id;
}

beforeAll(async () => {
  if (!pool || !finance) throw new Error("financial_test_database_required");
  customer = await actor("customer");
  developer = await actor("developer");
  outsider = await actor("outsider");
  admin = await actor("admin");
  await pool.query(
    "insert into public.user_roles (user_id,role) values ($1,'admin')",
    [admin],
  );
  await developers!.submitApplication(developer, {
    bio: "Synthetic developer biography for financial workflow testing.",
    city: "Shanghai",
    contact: "synthetic",
    displayName: "Synthetic Financial Developer",
    headline: "Financial workflow engineer",
    payoutSubjectName: "Synthetic Studio",
    payoutSubjectType: "individual",
    portfolio: {
      description: "Synthetic portfolio for financial workflow verification.",
      imageUrl: "https://example.invalid/p.png",
      title: "Synthetic portfolio",
      url: "https://example.invalid/p",
    },
    serviceScopes: ["website"],
    skills: ["PostgreSQL"],
  });
  await pool.query(
    "update public.developer_profiles set review_status='approved' where user_id=$1",
    [developer],
  );
});

afterAll(async () => {
  if (!pool) return;
  await pool.query("delete from public.audit_logs where actor_id=any($1::uuid[])", [identities]);
  await pool.query("delete from public.refunds where order_id in (select id from public.orders where customer_id=$1)", [customer]);
  await pool.query("delete from public.profit_shares where order_id in (select id from public.orders where customer_id=$1)", [customer]);
  await pool.query("delete from public.payments where order_id in (select id from public.orders where customer_id=$1)", [customer]);
  await pool.query("delete from public.orders where customer_id=$1", [customer]);
  await pool.query("delete from public.demands where customer_id=$1", [customer]);
  await pool.query("delete from public.auth_identities where id=any($1::uuid[])", [identities]);
  await pool.end();
});

integrationDescribe("PostgreSQL financial workflow", () => {
  it("completes without settlement and runs guarded historical refunds", async () => {
    const completionOrder = await order("completion", "accepted");
    await expect(
      finance!.completeAcceptedWithoutSettlement(outsider, completionOrder.id),
    ).rejects.toThrow("financial_completion_forbidden");
    await completeAcceptedOrderWithoutPlatformSettlementForCustomer(
      customer,
      completionOrder.id,
      finance!,
    );
    const completionState = await pool!.query<{
      payments: string;
      shares: string;
      status: string;
    }>(
      "select status,(select count(*)::text from public.payments where order_id=$1) payments,(select count(*)::text from public.profit_shares where order_id=$1) shares from public.orders where id=$1",
      [completionOrder.id],
    );
    expect(completionState.rows[0]).toEqual({
      payments: "0",
      shares: "0",
      status: "completed",
    });

    const refundedOrder = await order("refund-success", "refund_review");
    await succeededPayment(refundedOrder.id, "success");
    await expect(executeOrderRefund(
      new MockPaymentProvider(),
      { adminId: admin, orderId: refundedOrder.id, reason: "Approved historical refund" },
      finance!,
    )).resolves.toEqual({ orderStatus: "refunded", status: "succeeded" });
    const already = await finance!.prepareFullRefund(
      admin,
      refundedOrder.id,
      "Repeated historical refund",
    );
    expect(already.kind).toBe("already_succeeded");

    const sharedOrder = await order("share-guard", "refund_review");
    const sharedPayment = await succeededPayment(sharedOrder.id, "shared");
    await pool!.query(
      "insert into public.profit_shares (order_id,payment_id,platform_share_no,developer_amount_cents,commission_amount_cents,status) values ($1,$2,$3,108000,12000,'succeeded')",
      [sharedOrder.id, sharedPayment, "share-success"],
    );
    await expect(finance!.prepareFullRefund(
      admin,
      sharedOrder.id,
      "Must be blocked after sharing",
    )).rejects.toThrow("financial_share_already_succeeded");

    const failedOrder = await order("refund-failure", "refund_review");
    await succeededPayment(failedOrder.id, "failed");
    const prepared = await finance!.prepareFullRefund(
      admin,
      failedOrder.id,
      "Provider failure rehearsal",
    );
    if (prepared.kind !== "call_provider") throw new Error("financial_provider_call_expected");
    await finance!.finalizeFullRefund(admin, prepared.refundId, {
      providerRefundId: null,
      succeeded: false,
    });

    const state = await pool!.query<{
      audit: string;
      failed_order: string;
      failed_refund: string;
      history: string;
      success_order: string;
      success_refund: string;
    }>(
      "select (select status::text from public.orders where id=$1) success_order,(select status::text from public.refunds where order_id=$1) success_refund,(select status::text from public.orders where id=$2) failed_order,(select status::text from public.refunds where order_id=$2) failed_refund,(select count(*)::text from public.order_status_history where order_id in ($1,$2) and to_status in ('refunding','refunded','refund_review')) history,(select count(*)::text from public.audit_logs where actor_id=$3 and action in ('refund.started','refund.succeeded','refund.failed')) audit",
      [refundedOrder.id, failedOrder.id, admin],
    );
    expect(state.rows[0]).toEqual({
      audit: "4",
      failed_order: "refund_review",
      failed_refund: "failed",
      history: "4",
      success_order: "refunded",
      success_refund: "succeeded",
    });
  });
});
