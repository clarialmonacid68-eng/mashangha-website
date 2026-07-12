// @vitest-environment node
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresDemandRepository } from "@/lib/domain/demands/repositories/postgres";
import { PostgresDeveloperRepository } from "@/lib/domain/developers/repositories/postgres";
import { PostgresOrderRepository } from "@/lib/domain/orders/repositories/postgres";
import { PostgresQuoteRepository } from "@/lib/domain/quotes/repositories/postgres";

const connectionString = process.env.DOMESTIC_ORDER_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;
if (connectionString) {
  const url = new URL(connectionString);
  if (!new Set(["127.0.0.1", "localhost", "::1"]).has(url.hostname) || url.pathname !== "/mshcode_domestic_order_test" || url.search) throw new Error("refusing_unsafe_domestic_order_test_database_url");
}
const pool = connectionString ? new Pool({ connectionString, max: 5, ssl: false }) : undefined;
const demands = pool ? new PostgresDemandRepository(pool as never) : undefined;
const developers = pool ? new PostgresDeveloperRepository(pool as never) : undefined;
const quotes = pool ? new PostgresQuoteRepository(pool as never) : undefined;
const orders = pool ? new PostgresOrderRepository(pool as never) : undefined;
const identities: string[] = [];
let customer: string, developer: string, outsider: string;

async function actor(label: string) { const id = randomUUID(); identities.push(id); await pool!.query("select identity_id from public.create_domestic_identity_with_customer_role($1,$2,$3,'active',null,null)", [id, `${label}-${id}@example.invalid`, "pbkdf2_sha256$1$synthetic$order"]); return id; }
beforeAll(async () => {
  if (!pool || !orders) throw new Error("order_test_database_required");
  customer = await actor("customer"); developer = await actor("developer"); outsider = await actor("outsider");
  await developers!.submitApplication(developer, { bio: "Synthetic developer biography for order collaboration testing.", city: "Shanghai", contact: "synthetic", displayName: "Synthetic Developer", headline: "Production delivery engineer", payoutSubjectName: "Synthetic Studio", payoutSubjectType: "individual", portfolio: { description: "Synthetic portfolio for order collaboration verification.", imageUrl: "https://example.invalid/p.png", title: "Synthetic portfolio", url: "https://example.invalid/p" }, serviceScopes: ["website"], skills: ["PostgreSQL"] });
  await pool.query("update public.developer_profiles set review_status='approved' where user_id=$1", [developer]);
});
afterAll(async () => { if (!pool) return; await pool.query("delete from public.reviews where author_id=any($1::uuid[]) or subject_id=any($1::uuid[])", [identities]); await pool.query("delete from public.orders where customer_id=$1", [customer]); await pool.query("delete from public.demands where customer_id=$1", [customer]); await pool.query("delete from public.auth_identities where id=any($1::uuid[])", [identities]); await pool.end(); });

integrationDescribe("PostgreSQL order collaboration", () => {
  it("runs message, delivery, rejection, acceptance and review workflow", async () => {
    const demand = await demands!.createDraft(customer, { attachments: [], budgetMaxCents: 200000, budgetMinCents: 100000, cooperationMode: "fixed_scope", description: "Detailed synthetic order collaboration demand for testing.", expectedDeliveryDays: 14, projectType: "website", title: "Synthetic collaboration order" });
    await demands!.submitForReview(customer, demand.id); await demands!.publish(demand.id);
    const quote = await quotes!.create(developer, demand.id, { amountCents: 120000, deliveryDays: 10, expiresAt: "2099-01-01T00:00:00Z", proposal: "A detailed proposal for synthetic order collaboration testing." });
    const order = await quotes!.selectForOrder(customer, quote.id);
    expect(await orders!.getParticipantOrder(outsider, order.id)).toBeNull();
    expect(await orders!.listMessages(outsider, order.id)).toEqual([]);
    await orders!.createMessage(customer, order.id, { body: "Synthetic customer message", attachments: [{ fileName: "note.txt", sizeBytes: 4, storagePath: "synthetic/note.txt" }] });
    const first = await orders!.submitDelivery(developer, order.id, { deliveryUrl: "https://example.invalid/v1", notes: "First delivery notes" });
    await orders!.rejectDelivery(customer, order.id, "Please revise the delivery");
    const second = await orders!.submitDelivery(developer, order.id, { deliveryUrl: "https://example.invalid/v2", notes: "Second delivery notes" });
    expect(first.delivery.version).toBe(1); expect(second.delivery.version).toBe(2);
    const accepted = await orders!.acceptDelivery(customer, order.id); expect(accepted.status).toBe("accepted");
    await pool!.query("update public.orders set status='completed',completed_at=now() where id=$1", [order.id]);
    await orders!.createReview(customer, order.id, { rating: 5, body: "Synthetic review", isPublic: true });
    await expect(orders!.createReview(customer, order.id, { rating: 4 })).rejects.toThrow("order_repository_failed");
    const state = await pool!.query<{ attachments: string; deliveries: string; history: string; reviews: string }>("select (select count(*)::text from public.order_attachments where order_id=$1) attachments,(select count(*)::text from public.deliveries where order_id=$1) deliveries,(select count(*)::text from public.order_status_history where order_id=$1) history,(select count(*)::text from public.reviews where order_id=$1) reviews", [order.id]);
    expect(state.rows[0]).toEqual({ attachments: "1", deliveries: "2", history: "4", reviews: "1" });
  });
});
