// @vitest-environment node
import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PostgresAdminRepository } from "@/lib/domain/admin/repositories/postgres";
import { PostgresDemandRepository } from "@/lib/domain/demands/repositories/postgres";
import { PostgresDeveloperRepository } from "@/lib/domain/developers/repositories/postgres";
import { PostgresOrderRepository } from "@/lib/domain/orders/repositories/postgres";

const connectionString = process.env.DOMESTIC_ADMIN_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;

if (connectionString) {
  const url = new URL(connectionString);
  const loopback = new Set(["127.0.0.1", "localhost", "::1"]);
  if (
    !loopback.has(url.hostname) ||
    url.pathname !== "/mshcode_domestic_admin_test" ||
    url.search
  ) {
    throw new Error("refusing_unsafe_domestic_admin_test_database_url");
  }
}

const pool = connectionString
  ? new Pool({ connectionString, max: 5, ssl: false })
  : undefined;
const adminRepository = pool
  ? new PostgresAdminRepository(pool as never)
  : undefined;
const demandRepository = pool
  ? new PostgresDemandRepository(pool as never)
  : undefined;
const developerRepository = pool
  ? new PostgresDeveloperRepository(pool as never)
  : undefined;
const orderRepository = pool
  ? new PostgresOrderRepository(pool as never)
  : undefined;

const identities: string[] = [];
let adminA: string;
let adminB: string;
let customer: string;
let developer: string;
let demandId: string;
let orderId: string;
let paymentId: string;

async function createActor(label: string) {
  const id = randomUUID();
  identities.push(id);
  await pool!.query(
    "select identity_id from public.create_domestic_identity_with_customer_role($1,$2,$3,'active',null,null)",
    [id, `${label}-${id}@example.invalid`, "pbkdf2_sha256$1$synthetic$admin"],
  );
  return id;
}

beforeAll(async () => {
  if (
    !pool ||
    !adminRepository ||
    !demandRepository ||
    !developerRepository ||
    !orderRepository
  ) {
    throw new Error("admin_test_database_required");
  }

  adminA = await createActor("admin-a");
  adminB = await createActor("admin-b");
  customer = await createActor("customer");
  developer = await createActor("developer");
  await pool.query(
    "insert into public.user_roles (user_id,role) values ($1,'admin'),($2,'admin')",
    [adminA, adminB],
  );

  await developerRepository.submitApplication(developer, {
    bio: "Synthetic developer biography for admin governance rehearsal.",
    city: "Shanghai",
    contact: "synthetic@example.invalid",
    displayName: "Synthetic Admin Developer",
    headline: "Admin governance workflow engineer",
    payoutSubjectName: "Synthetic Studio",
    payoutSubjectType: "individual",
    portfolio: {
      description: "Synthetic portfolio for admin governance verification.",
      imageUrl: "https://example.invalid/admin.png",
      title: "Synthetic admin portfolio",
      url: "https://example.invalid/admin",
    },
    serviceScopes: ["website"],
    skills: ["PostgreSQL"],
  });

  const demand = await demandRepository.createDraft(customer, {
    attachments: [],
    budgetMaxCents: 200_000,
    budgetMinCents: 100_000,
    cooperationMode: "fixed_scope",
    description: "Detailed synthetic demand for admin governance rehearsal.",
    expectedDeliveryDays: 14,
    projectType: "website",
    title: "Synthetic admin governance demand",
  });
  demandId = demand.id;
  await demandRepository.submitForReview(customer, demandId);

  orderId = (
    await pool.query<{ id: string }>(
      "insert into public.orders (customer_id,developer_id,demand_id,amount_cents,commission_bps,status) values ($1,$2,$3,120000,1000,'closed') returning id",
      [customer, developer, demandId],
    )
  ).rows[0]!.id;
  paymentId = (
    await pool.query<{ id: string }>(
      "insert into public.payments (order_id,provider,platform_payment_no,amount_cents,status,idempotency_key) values ($1,'mock',$2,120000,'failed',$3) returning id",
      [orderId, `admin-payment-${orderId}`, `admin-payment-key-${orderId}`],
    )
  ).rows[0]!.id;
});

afterAll(async () => {
  if (!pool) return;
  await pool.query(
    "delete from public.audit_logs where actor_id=any($1::uuid[]) or entity_id=any($2::text[])",
    [identities, [customer, developer, demandId, orderId, paymentId]],
  );
  await pool.query("delete from public.payments where id=$1", [paymentId]);
  await pool.query("delete from public.orders where id=$1", [orderId]);
  await pool.query("delete from public.demands where id=$1", [demandId]);
  await pool.query(
    "delete from public.auth_identities where id=any($1::uuid[])",
    [identities],
  );
  await pool.end();
});

integrationDescribe("PostgreSQL admin governance workflow", () => {
  it("enforces administrator safety and atomically governs every domain", async () => {
    await expect(adminRepository!.listUsers(customer)).rejects.toThrow(
      "admin_forbidden",
    );

    await expect(
      adminRepository!.setUserSuspension(
        adminA,
        adminA,
        true,
        "self suspension must fail",
      ),
    ).rejects.toThrow("admin_self_suspension_forbidden");

    await adminRepository!.setUserSuspension(
      adminA,
      adminB,
      true,
      "temporary safety verification",
    );
    await expect(
      adminRepository!.setUserSuspension(
        adminA,
        adminA,
        true,
        "last administrator must remain active",
      ),
    ).rejects.toThrow("admin_last_active_forbidden");
    await adminRepository!.setUserSuspension(
      adminA,
      adminB,
      false,
      "restore second administrator",
    );

    await adminRepository!.setUserSuspension(
      adminA,
      customer,
      true,
      "temporary customer suspension",
    );
    await adminRepository!.setUserSuspension(
      adminA,
      customer,
      false,
      "restore customer",
    );

    await demandRepository!.reviewAdmin(
      adminA,
      demandId,
      "approve",
      "demand verified",
    );
    await expect(
      demandRepository!.reviewAdmin(
        adminA,
        demandId,
        "reject",
        "duplicate review must fail",
      ),
    ).rejects.toThrow("demand_review_state_invalid");
    await demandRepository!.setAdminSuspended(
      adminA,
      demandId,
      true,
      "demand policy suspension",
    );

    await developerRepository!.reviewAdmin(
      adminA,
      developer,
      "approve",
      "developer verified",
    );
    await expect(
      developerRepository!.reviewAdmin(
        adminA,
        developer,
        "reject",
        "duplicate review must fail",
      ),
    ).rejects.toThrow("developer_review_state_invalid");

    await orderRepository!.setAdminFrozen(
      adminA,
      orderId,
      true,
      "order investigation",
    );

    const beforePaymentReview = await pool!.query<{
      amount_cents: string;
      audits: string;
      profit_shares: string;
      provider: string;
      refunds: string;
      status: string;
    }>(
      `select payment.amount_cents::text,payment.provider,payment.status::text,
        (select count(*)::text from public.audit_logs where entity_type='payment' and entity_id=payment.id::text) audits,
        (select count(*)::text from public.refunds where payment_id=payment.id) refunds,
        (select count(*)::text from public.profit_shares where payment_id=payment.id) profit_shares
       from public.payments payment where payment.id=$1`,
      [paymentId],
    );
    await adminRepository!.recordPaymentReview(
      adminA,
      paymentId,
      "provider confirmed historical failure",
    );
    const afterPaymentReview = await pool!.query<{
      amount_cents: string;
      audits: string;
      profit_shares: string;
      provider: string;
      refunds: string;
      status: string;
    }>(
      `select payment.amount_cents::text,payment.provider,payment.status::text,
        (select count(*)::text from public.audit_logs where entity_type='payment' and entity_id=payment.id::text) audits,
        (select count(*)::text from public.refunds where payment_id=payment.id) refunds,
        (select count(*)::text from public.profit_shares where payment_id=payment.id) profit_shares
       from public.payments payment where payment.id=$1`,
      [paymentId],
    );

    expect(beforePaymentReview.rows[0]).toEqual({
      amount_cents: "120000",
      audits: "0",
      profit_shares: "0",
      provider: "mock",
      refunds: "0",
      status: "failed",
    });
    expect(afterPaymentReview.rows[0]).toEqual({
      ...beforePaymentReview.rows[0],
      audits: "1",
    });

    const state = await pool!.query<{
      demand_audits: string;
      demand_status: string;
      developer_audits: string;
      developer_status: string;
      order_audits: string;
      order_frozen: boolean;
      user_audits: string;
    }>(
      `select
        (select count(*)::text from public.audit_logs where entity_type='profile' and entity_id=$1::text) user_audits,
        (select status::text from public.demands where id=$2) demand_status,
        (select count(*)::text from public.audit_logs where entity_type='demand' and entity_id=$2::text) demand_audits,
        (select review_status::text from public.developer_profiles where user_id=$3) developer_status,
        (select count(*)::text from public.audit_logs where entity_type='developer_profile' and entity_id=$3::text) developer_audits,
        (select is_frozen from public.orders where id=$4) order_frozen,
        (select count(*)::text from public.audit_logs where entity_type='order' and entity_id=$4::text) order_audits`,
      [customer, demandId, developer, orderId],
    );
    expect(state.rows[0]).toEqual({
      demand_audits: "2",
      demand_status: "published",
      developer_audits: "1",
      developer_status: "approved",
      order_audits: "1",
      order_frozen: true,
      user_audits: "2",
    });
  });
});
