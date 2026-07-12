// @vitest-environment node
import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PostgresDemandRepository } from "@/lib/domain/demands/repositories/postgres";
import { PostgresDeveloperRepository } from "@/lib/domain/developers/repositories/postgres";
import { PostgresDisputeRepository } from "@/lib/domain/disputes/repositories/postgres";
import { PostgresQuoteRepository } from "@/lib/domain/quotes/repositories/postgres";

const connectionString = process.env.DOMESTIC_DISPUTE_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;
if (connectionString) {
  const url = new URL(connectionString);
  const localHosts = new Set(["127.0.0.1", "localhost", "::1"]);
  if (
    !localHosts.has(url.hostname) ||
    url.pathname !== "/mshcode_domestic_dispute_test" ||
    url.search
  ) {
    throw new Error("refusing_unsafe_domestic_dispute_test_database_url");
  }
}

const pool = connectionString
  ? new Pool({ connectionString, max: 5, ssl: false })
  : undefined;
const demands = pool ? new PostgresDemandRepository(pool as never) : undefined;
const developers = pool ? new PostgresDeveloperRepository(pool as never) : undefined;
const disputes = pool ? new PostgresDisputeRepository(pool as never) : undefined;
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
    [id, `${label}-${id}@example.invalid`, "pbkdf2_sha256$1$synthetic$order"],
  );
  return id;
}

beforeAll(async () => {
  if (!pool || !disputes) throw new Error("dispute_test_database_required");
  customer = await actor("customer");
  developer = await actor("developer");
  outsider = await actor("outsider");
  admin = await actor("admin");
  await pool.query(
    "insert into public.user_roles (user_id,role) values ($1,'admin')",
    [admin],
  );
  await developers!.submitApplication(developer, {
    bio: "Synthetic developer biography for dispute workflow testing.",
    city: "Shanghai",
    contact: "synthetic",
    displayName: "Synthetic Dispute Developer",
    headline: "Dispute workflow engineer",
    payoutSubjectName: "Synthetic Studio",
    payoutSubjectType: "individual",
    portfolio: {
      description: "Synthetic portfolio for dispute workflow verification.",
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
  await pool.query("delete from public.disputes where opened_by=any($1::uuid[])", [identities]);
  await pool.query("delete from public.orders where customer_id=$1", [customer]);
  await pool.query("delete from public.demands where customer_id=$1", [customer]);
  await pool.query("delete from public.auth_identities where id=any($1::uuid[])", [identities]);
  await pool.end();
});

integrationDescribe("PostgreSQL dispute workflow", () => {
  it("enforces evidence scope and resolves a ruling atomically", async () => {
    const demand = await demands!.createDraft(customer, {
      attachments: [],
      budgetMaxCents: 200000,
      budgetMinCents: 100000,
      cooperationMode: "fixed_scope",
      description: "Detailed synthetic dispute workflow demand for testing.",
      expectedDeliveryDays: 14,
      projectType: "website",
      title: "Synthetic dispute workflow",
    });
    await demands!.submitForReview(customer, demand.id);
    await demands!.publish(demand.id);
    const quote = await quotes!.create(developer, demand.id, {
      amountCents: 120000,
      deliveryDays: 10,
      expiresAt: "2099-01-01T00:00:00Z",
      proposal: "A detailed proposal for synthetic dispute workflow testing.",
    });
    const order = await quotes!.selectForOrder(customer, quote.id);
    await pool!.query("update public.orders set status='delivered' where id=$1", [order.id]);

    const dispute = await disputes!.open(customer, order.id, {
      reason: "Synthetic delivery evidence requires administrator review.",
      requestedResolution: "refund",
    });
    await pool!.query(
      "insert into public.dispute_evidence (dispute_id,submitted_by,storage_path,description) values ($1,$2,$3,$4)",
      [dispute.id, customer, "synthetic/evidence.txt", "Synthetic evidence metadata"],
    );

    expect(await disputes!.getParticipantDetail(outsider, dispute.id)).toBeNull();
    expect(await disputes!.listParticipantEvidence(outsider, dispute.id)).toEqual([]);
    expect(await disputes!.listParticipantEvidence(customer, dispute.id)).toHaveLength(1);
    expect(await disputes!.listAdminDisputes(outsider)).toEqual([]);
    expect((await disputes!.listAdminDisputes(admin)).some((item) => item.id === dispute.id)).toBe(true);

    const resolved = await disputes!.resolve(
      admin,
      dispute.id,
      "refund",
      "Evidence supports the synthetic full refund ruling.",
    );
    expect(resolved.dispute.status).toBe("resolved_refund");
    expect(resolved.order.status).toBe("refund_review");
    await expect(
      disputes!.resolve(admin, dispute.id, "continue", "Second ruling must fail."),
    ).rejects.toThrow("dispute_already_resolved");

    const state = await pool!.query<{
      audit: string;
      evidence: string;
      history: string;
    }>(
      "select (select count(*)::text from public.dispute_evidence where dispute_id=$1) evidence,(select count(*)::text from public.order_status_history where order_id=$2 and to_status in ('disputed','refund_review')) history,(select count(*)::text from public.audit_logs where entity_type='dispute' and entity_id=$1::text and action='dispute.resolve_refund') audit",
      [dispute.id, order.id],
    );
    expect(state.rows[0]).toEqual({ audit: "1", evidence: "1", history: "2" });
  });
});
