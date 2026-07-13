import { createServiceClient } from "@/lib/auth/server";
import type { Database } from "@/lib/db/types";
import { SupabaseProductRepository } from "@/lib/domain/products/repositories/supabase";
import { PostgresProductRepository } from "@/lib/domain/products/repositories/postgres";
import type { ProductCategory } from "@/lib/domain/products/schema";

type Tables = Database["public"]["Tables"];
type ProductRow = Tables["products"]["Row"];

export type ProductFilters = { category?: string; keyword?: string };
export type PublicProduct = Pick<ProductRow, "id" | "seller_id" | "title" | "summary" | "description" | "category" | "price_cents" | "delivery_type" | "published_at">;
export type SellerProduct = Pick<ProductRow, "id" | "title" | "summary" | "category" | "price_cents" | "status" | "review_notes" | "is_suspended" | "created_at">;
export type AdminProduct = Pick<ProductRow, "id" | "seller_id" | "title" | "summary" | "category" | "price_cents" | "status" | "review_notes" | "is_suspended" | "created_at">;
export type BuyerPurchase = Pick<Tables["product_purchases"]["Row"], "id" | "product_id" | "amount_cents" | "status" | "delivered_payload" | "created_at"> & { products?: { title: string | null } | null };
export type CreateProductInput = { category: ProductCategory; description: string; fulfillment: string; priceCents: number; summary: string; title: string };
export type ReviewDecision = "approve" | "reject";

export type ProductRepository = {
  createForReview(actorId: string, input: CreateProductInput): Promise<ProductRow>;
  createPurchaseIntent(actorId: string, productId: string): Promise<Tables["product_purchases"]["Row"]>;
  getPublished(productId: string): Promise<PublicProduct | null>;
  listAdmin(adminId: string): Promise<AdminProduct[]>;
  listBuyerPurchases(actorId: string): Promise<BuyerPurchase[]>;
  listPublished(filters: ProductFilters): Promise<PublicProduct[]>;
  listSeller(actorId: string): Promise<SellerProduct[]>;
  review(adminId: string, productId: string, decision: ReviewDecision, note: string): Promise<ProductRow>;
  setSuspended(adminId: string, productId: string, suspended: boolean, note: string): Promise<ProductRow>;
};

let repository: ProductRepository | null = null;
export function getProductRepository(): ProductRepository {
  if (repository) return repository;
  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");
  if (backend === "supabase") {
    repository = new SupabaseProductRepository(createServiceClient());
    return repository;
  }
  if (backend === "postgres") {
    if (process.env.NODE_ENV === "production") throw new Error("postgres_business_not_ready_for_production");
    repository = new PostgresProductRepository();
    return repository;
  }
  throw new Error("data_backend_invalid");
}
