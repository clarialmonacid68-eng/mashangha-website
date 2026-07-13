import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database, Json } from "@/lib/db/types";
import type { CreateProductInput, ProductFilters, ProductRepository, ReviewDecision } from "@/lib/domain/products/repository";

type Service = SupabaseClient<Database>;
const PUBLIC_COLUMNS = "id, seller_id, title, summary, description, category, price_cents, delivery_type, published_at";

export class SupabaseProductRepository implements ProductRepository {
  constructor(private readonly db: Service) {}

  async listPublished(filters: ProductFilters) {
    let query = this.db.from("products").select(PUBLIC_COLUMNS).eq("status", "published").eq("is_suspended", false).order("published_at", { ascending: false }).limit(24);
    if (filters.category) query = query.eq("category", filters.category);
    if (filters.keyword) query = query.or(`title.ilike.%${filters.keyword}%,summary.ilike.%${filters.keyword}%`);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return data ?? [];
  }
  async getPublished(productId: string) { const { data, error } = await this.db.from("products").select(PUBLIC_COLUMNS).eq("id", productId).eq("status", "published").eq("is_suspended", false).maybeSingle(); if (error) throw new Error(error.message); return data; }
  async listSeller(actorId: string) { const { data, error } = await this.db.from("products").select("id, title, summary, category, price_cents, status, review_notes, is_suspended, created_at").eq("seller_id", actorId).order("created_at", { ascending: false }); if (error) throw new Error(error.message); return data ?? []; }
  async listBuyerPurchases(actorId: string) { const { data, error } = await this.db.from("product_purchases").select("id, product_id, amount_cents, status, delivered_payload, created_at, products(title)").eq("buyer_id", actorId).order("created_at", { ascending: false }); if (error) throw new Error(error.message); return data ?? []; }
  async createForReview(actorId: string, input: CreateProductInput) { const { data, error } = await this.db.rpc("create_product_for_review_as_actor", { target_actor_id: actorId, target_category: input.category, target_description: input.description, target_fulfillment: input.fulfillment, target_price_cents: input.priceCents, target_summary: input.summary, target_title: input.title }); if (error) throw new Error(error.message); return data; }
  async createPurchaseIntent(actorId: string, productId: string) { const { data, error } = await this.db.rpc("purchase_product_as_actor", { target_actor_id: actorId, target_product_id: productId }); if (error) throw new Error(error.message); return data; }
  async listAdmin(adminId: string) { await this.requireAdmin(adminId); const { data, error } = await this.db.from("products").select("id, seller_id, title, summary, category, price_cents, status, review_notes, is_suspended, created_at").order("created_at", { ascending: false }).limit(50); if (error) throw new Error(error.message); return data ?? []; }
  async review(adminId: string, productId: string, decision: ReviewDecision, note: string) { await this.requireAdmin(adminId); const approve = decision === "approve"; const { data, error } = await this.db.from("products").update({ published_at: approve ? new Date().toISOString() : null, review_notes: note, status: approve ? "published" : "rejected" }).eq("id", productId).select().single(); if (error) throw new Error(error.message); await this.audit(adminId, `product.${decision}`, productId, { note }); return data; }
  async setSuspended(adminId: string, productId: string, suspended: boolean, note: string) { await this.requireAdmin(adminId); const { data, error } = await this.db.from("products").update({ is_suspended: suspended }).eq("id", productId).select().single(); if (error) throw new Error(error.message); await this.audit(adminId, suspended ? "product.suspend" : "product.resume", productId, { note }); return data; }
  private async requireAdmin(adminId: string) { const { data: role } = await this.db.from("user_roles").select("user_id").eq("user_id", adminId).eq("role", "admin").maybeSingle(); const { data: profile } = await this.db.from("profiles").select("id").eq("id", adminId).eq("is_suspended", false).maybeSingle(); if (!role || !profile) throw new Error("product_admin_forbidden"); }
  private async audit(adminId: string, action: string, productId: string, metadata: Record<string, unknown>) { const { error } = await this.db.from("audit_logs").insert({ action, actor_id: adminId, entity_id: productId, entity_type: "product", metadata: metadata as Json }); if (error) throw new Error(error.message); }
}
