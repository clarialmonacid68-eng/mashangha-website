// @vitest-environment node

import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PostgresDemandRepository } from "@/lib/domain/demands/repositories/postgres";
import { PostgresDeveloperRepository } from "@/lib/domain/developers/repositories/postgres";
import { PostgresQuoteRepository } from "@/lib/domain/quotes/repositories/postgres";

const connectionString = process.env.DOMESTIC_MARKETPLACE_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;

function assertSafeTarget(value: string | undefined) {
  if (!value) return;
  const target = new URL(value);
  if (!new Set(["127.0.0.1", "::1", "localhost"]).has(target.hostname) || target.pathname !== "/mshcode_domestic_marketplace_test" || target.search) {
    throw new Error("refusing_unsafe_domestic_marketplace_test_database_url");
  }
}
assertSafeTarget(connectionString);

const pool = connectionString ? new Pool({ connectionString, max: 6, ssl: false }) : undefined;
const demands = pool ? new PostgresDemandRepository(pool as never) : undefined;
const developers = pool ? new PostgresDeveloperRepository(pool as never) : undefined;
const quotes = pool ? new PostgresQuoteRepository(pool as never) : undefined;
const identities: string[] = [];
let customerId: string;
let otherCustomerId: string;
let developerAId: string;
let developerBId: string;

const developerApplication = {
  bio: "Synthetic approved developer used for marketplace PostgreSQL testing.", city: "Shanghai", contact: "synthetic-contact",
  displayName: "Synthetic Developer", headline: "Production delivery engineer",
  payoutSubjectName: "Synthetic Studio", payoutSubjectType: "individual" as const,
  portfolio: { description: "Synthetic portfolio for marketplace integration testing.", imageUrl: "https://example.invalid/p.png", title: "Synthetic portfolio", url: "https://example.invalid/p" },
  serviceScopes: ["website"], skills: ["PostgreSQL"],
};

async function actor(label: string) {
  const id = randomUUID(); identities.push(id);
  await pool!.query("select identity_id from public.create_domestic_identity_with_customer_role($1,$2,$3,'active',null,null)", [id, `${label}-${id}@example.invalid`, "pbkdf2_sha256$1$synthetic$marketplace"]);
  return id;
}

beforeAll(async () => {
  if (!pool || !demands || !developers || !quotes) throw new Error("marketplace_test_database_required");
  customerId = await actor("customer"); otherCustomerId = await actor("other");
  developerAId = await actor("developer-a"); developerBId = await actor("developer-b");
  for (const id of [developerAId, developerBId]) {
    await developers.submitApplication(id, developerApplication);
    await pool.query("update public.developer_profiles set review_status='approved', reviewed_at=now() where user_id=$1", [id]);
  }
});

afterAll(async () => {
  if (!pool) return;
  await pool.query("delete from public.orders where customer_id = any($1::uuid[])", [[customerId, otherCustomerId].filter(Boolean)]);
  await pool.query("delete from public.demands where customer_id = any($1::uuid[])", [[customerId, otherCustomerId].filter(Boolean)]);
  await pool.query("delete from public.auth_identities where id = any($1::uuid[])", [identities]);
  await pool.end();
});

integrationDescribe("PostgreSQL demand and quote repositories", () => {
  it("runs the published-demand and concurrent quote-selection workflow", async () => {
    const draft = await demands!.createDraft(customerId, {
      attachments: [{ contentType: "text/plain", fileName: "spec.txt", sizeBytes: 24, storagePath: "synthetic/spec.txt" }],
      budgetMaxCents: 200000, budgetMinCents: 100000, cooperationMode: "fixed_scope",
      description: "A detailed synthetic website demand for marketplace testing.", expectedDeliveryDays: 14,
      projectType: "website", title: "Synthetic website demand",
    });
    await demands!.submitForReview(customerId, draft.id);
    await demands!.publish(draft.id);
    const visible = await demands!.listPublished({ keyword: "Synthetic website", maxDeliveryDays: 20 });
    expect(visible.map(({ id }) => id)).toContain(draft.id);

    const input = { amountCents: 120000, deliveryDays: 10, expiresAt: "2099-01-01T00:00:00.000Z", proposal: "A detailed synthetic proposal for the published customer demand." };
    await expect(quotes!.create(customerId, draft.id, input)).rejects.toThrow("quote_developer_not_approved");
    const quoteA = await quotes!.create(developerAId, draft.id, input);
    const quoteB = await quotes!.create(developerBId, draft.id, { ...input, amountCents: 130000 });
    await expect(quotes!.selectForOrder(otherCustomerId, quoteA.id)).rejects.toThrow("quote_selection_forbidden");

    const outcomes = await Promise.allSettled([
      quotes!.selectForOrder(customerId, quoteA.id),
      quotes!.selectForOrder(customerId, quoteB.id),
    ]);
    expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(({ status }) => status === "rejected")).toHaveLength(1);

    const state = await pool!.query<{ demand_status: string; order_count: string; selected_count: string; rejected_count: string }>(`
      select d.status::text as demand_status,
        (select count(*)::text from public.orders where demand_id=d.id) as order_count,
        (select count(*)::text from public.quotes where demand_id=d.id and status='selected') as selected_count,
        (select count(*)::text from public.quotes where demand_id=d.id and status='rejected') as rejected_count
      from public.demands d where d.id=$1
    `, [draft.id]);
    expect(state.rows[0]).toEqual({ demand_status: "matched", order_count: "1", rejected_count: "1", selected_count: "1" });
  });
});
