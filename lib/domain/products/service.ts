import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/types";
import { logBusinessEvent, logError } from "@/lib/observability/logger";
import { parseProductInput, type ProductInput } from "@/lib/domain/products/schema";

type Service = SupabaseClient<Database>;

const PUBLIC_COLUMNS =
  "id, seller_id, title, summary, description, category, price_cents, delivery_type, published_at";

function sanitizeSearchKeyword(keyword: string) {
  return keyword
    .replace(/[%,().{}[\]"'\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type ProductFilters = {
  category?: string;
  keyword?: string;
};

export async function listPublishedProducts(
  supabase: Service,
  filters: ProductFilters = {},
) {
  let query = supabase
    .from("products")
    .select(PUBLIC_COLUMNS)
    .eq("status", "published")
    .eq("is_suspended", false)
    .order("published_at", { ascending: false })
    .limit(24);

  if (filters.category) {
    query = query.eq("category", filters.category);
  }

  const keyword = filters.keyword ? sanitizeSearchKeyword(filters.keyword) : "";
  if (keyword) {
    query = query.or(
      `title.ilike.%${keyword}%,summary.ilike.%${keyword}%`,
    );
  }

  const { data, error } = await query;

  if (error) {
    if (isMissingOptionalMarketplaceTable(error.message)) {
      logMissingOptionalMarketplaceSchema("listPublishedProducts", error);
      return [];
    }

    throw new Error(error.message);
  }

  return data ?? [];
}

export async function getPublishedProduct(supabase: Service, id: string) {
  const { data, error } = await supabase
    .from("products")
    .select(PUBLIC_COLUMNS)
    .eq("id", id)
    .eq("status", "published")
    .eq("is_suspended", false)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function listSellerProducts(service: Service, actorId: string) {
  const { data, error } = await service
    .from("products")
    .select(
      "id, title, summary, category, price_cents, status, review_notes, is_suspended, created_at",
    )
    .eq("seller_id", actorId)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

/**
 * Create a product draft plus its private fulfillment secret, then submit it
 * for review. The secret (license code / link) lives in product_secrets and is
 * never exposed by public queries.
 */
export async function createProductForReview(
  service: Service,
  actorId: string,
  input: ProductInput,
) {
  const parsed = parseProductInput(input);
  const { data, error } = await service.rpc(
    "create_product_for_review_as_actor",
    {
      target_actor_id: actorId,
      target_category: parsed.category,
      target_description: parsed.description,
      target_fulfillment: parsed.fulfillment.trim(),
      target_price_cents: Math.round(parsed.priceYuan * 100),
      target_summary: parsed.summary,
      target_title: parsed.title,
    },
  );

  if (error) {
    throw new Error(error.message);
  }

  logBusinessEvent("product.submitted", { productId: data.id });

  return data;
}

export async function purchaseProduct(
  service: Service,
  actorId: string,
  productId: string,
) {
  const { data, error } = await service.rpc("purchase_product_as_actor", {
    target_actor_id: actorId,
    target_product_id: productId,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function confirmProductPurchase(
  supabase: Service,
  purchaseId: string,
) {
  const { data, error } = await supabase.rpc("confirm_product_purchase", {
    purchase_id: purchaseId,
  });

  if (error) {
    throw new Error(error.message);
  }

  logBusinessEvent("product.purchased", { purchaseId });

  return data;
}

export async function listBuyerPurchases(service: Service, actorId: string) {
  const { data, error } = await service
    .from("product_purchases")
    .select(
      "id, product_id, amount_cents, status, delivered_payload, created_at, products(title)",
    )
    .eq("buyer_id", actorId)
    .order("created_at", { ascending: false });

  if (error) {
    if (isMissingOptionalMarketplaceTable(error.message)) {
      logMissingOptionalMarketplaceSchema("listBuyerPurchases", error);
      return [];
    }

    throw new Error(error.message);
  }

  return data ?? [];
}

function isMissingOptionalMarketplaceTable(message: string) {
  return (
    message.includes("public.product_purchases") ||
    message.includes("public.products")
  );
}

function logMissingOptionalMarketplaceSchema(operation: string, error: unknown) {
  logError("products.optional_marketplace_schema_missing", error, {
    operation,
  });
}
