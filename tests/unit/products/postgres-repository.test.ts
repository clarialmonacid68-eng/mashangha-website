import { beforeEach, describe, expect, it, vi } from "vitest";
import { PostgresProductRepository } from "@/lib/domain/products/repositories/postgres";

beforeEach(() => { vi.spyOn(console, "info").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); });
function db(query: ReturnType<typeof vi.fn>) { return { connect: vi.fn(async () => ({ query, release: vi.fn() })), query }; }

describe("PostgresProductRepository", () => {
  it("uses safe public columns and parameterized visibility filters", async () => {
    const query = vi.fn(async (sql: string, values?: unknown[]) => { void sql; void values; return { rows: [], rowCount: 0 }; });
    const repo = new PostgresProductRepository(db(query) as never);
    await repo.listPublished({ category: "automation_tool", keyword: "CRM" });
    await repo.getPublished("product-1");
    for (const [sql] of query.mock.calls) { expect(sql).toContain("status='published'"); expect(sql).toContain("not is_suspended"); expect(sql).not.toContain("product_secrets"); expect(sql).not.toContain("delivered_payload"); }
    expect(query.mock.calls[0]?.[1]).toEqual(["automation_tool", "%CRM%"]);
  });
  it("atomically creates product, secret and pending review", async () => {
    const calls: string[] = [];
    const query = vi.fn(async (sql: string) => { calls.push(sql); if (sql.includes("developer_profiles")) return { rows: [{ id: "seller-1" }], rowCount: 1 }; if (sql.includes("insert into public.products")) return { rows: [{ id: "product-1", seller_id: "seller-1", status: "draft" }], rowCount: 1 }; if (sql.includes("update public.products")) return { rows: [{ id: "product-1", seller_id: "seller-1", status: "pending_review" }], rowCount: 1 }; return { rows: [], rowCount: 1 }; });
    const repo = new PostgresProductRepository(db(query) as never);
    await repo.createForReview("seller-1", { category: "automation_tool", description: "Detailed product description.", fulfillment: "secret", priceCents: 10000, summary: "Useful app", title: "Useful App" });
    expect(calls.findIndex((s) => s.includes("insert into public.products"))).toBeLessThan(calls.findIndex((s) => s.includes("insert into public.product_secrets")));
    expect(calls.findIndex((s) => s.includes("product_secrets"))).toBeLessThan(calls.findIndex((s) => s.includes("update public.products")));
    expect(calls.at(-1)).toBe("COMMIT");
  });
  it("locks published products for offline purchase intent and rejects self purchase", async () => {
    const query = vi.fn(async (sql: string) => { if (sql.includes("from public.profiles")) return { rows: [{ id: "buyer-1" }], rowCount: 1 }; if (sql.includes("from public.products")) return { rows: [{ id: "product-1", is_suspended: false, seller_id: "buyer-1", status: "published" }], rowCount: 1 }; return { rows: [], rowCount: 1 }; });
    const repo = new PostgresProductRepository(db(query) as never);
    await expect(repo.createPurchaseIntent("buyer-1", "product-1")).rejects.toThrow("product_self_purchase_forbidden");
    expect(query.mock.calls.some(([sql]) => String(sql).includes("for update"))).toBe(true);
  });
  it("reviews and suspends with admin verification and audit in transactions", async () => {
    const calls: Array<{ sql: string; values?: unknown[] }> = [];
    const query = vi.fn(async (sql: string, values?: unknown[]) => { calls.push({ sql, values }); if (sql.includes("user_roles")) return { rows: [{ id: "admin-1" }], rowCount: 1 }; if (sql.includes("select * from public.products")) return { rows: [{ id: "product-1", status: "pending_review" }], rowCount: 1 }; if (sql.includes("update public.products")) return { rows: [{ id: "product-1", status: "published" }], rowCount: 1 }; return { rows: [], rowCount: 1 }; });
    const repo = new PostgresProductRepository(db(query) as never);
    await repo.review("admin-1", "product-1", "approve", "approved");
    expect(calls.find(({ sql }) => sql.includes("update public.products"))?.sql).toContain(
      "status=$2::public.product_status",
    );
    expect(calls.some(({ sql, values }) => sql.includes("audit_logs") && values?.includes("product.approve"))).toBe(true);
    expect(calls.at(-1)?.sql).toBe("COMMIT");
  });
});
