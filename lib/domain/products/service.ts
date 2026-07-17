import { logBusinessEvent, logError } from "@/lib/observability/logger";
import { getProductRepository, type ProductFilters, type ProductRepository, type ReviewDecision } from "@/lib/domain/products/repository";
import { parseProductInput, type ProductInput } from "@/lib/domain/products/schema";

function sanitizeSearchKeyword(keyword: string) {
  return keyword.replace(/[%,().{}[\]"'\\]/g, " ").replace(/\s+/g, " ").trim();
}

export type { ProductFilters };

export async function listPublishedProducts(filters: ProductFilters = {}, repository: ProductRepository = getProductRepository()) {
  const normalized = { ...filters, keyword: filters.keyword ? sanitizeSearchKeyword(filters.keyword) : undefined };
  if (!normalized.keyword) delete normalized.keyword;
  try { return await repository.listPublished(normalized); } catch (error) { if (missingOptional(error)) { logMissing("listPublishedProducts", error); return []; } throw error; }
}
export function getPublishedProduct(id: string, repository: ProductRepository = getProductRepository()) { return repository.getPublished(id); }
export function listSellerProducts(actorId: string, repository: ProductRepository = getProductRepository()) { return repository.listSeller(actorId); }
export async function listBuyerPurchases(actorId: string, repository: ProductRepository = getProductRepository()) { try { return await repository.listBuyerPurchases(actorId); } catch (error) { if (missingOptional(error)) { logMissing("listBuyerPurchases", error); return []; } throw error; } }
export function listAdminProducts(adminId: string, repository: ProductRepository = getProductRepository()) { return repository.listAdmin(adminId); }

export async function createProductForReview(actorId: string, input: ProductInput, repository: ProductRepository = getProductRepository()) {
  const parsed = parseProductInput(input);
  const product = await repository.createForReview(actorId, { ...parsed, fulfillment: parsed.fulfillment.trim(), priceCents: Math.round(parsed.priceYuan * 100) });
  logBusinessEvent("product.submitted", { productId: product.id });
  return product;
}
export function purchaseProduct(actorId: string, productId: string, repository: ProductRepository = getProductRepository()) { return repository.createPurchaseIntent(actorId, productId); }

export type ProductModerationResult = { entityId: string; ok: true } | { ok: false; reason: "missing_note" };
export async function reviewProduct(input: { adminId: string; decision: string; note: string; productId: string }, repository: ProductRepository = getProductRepository()): Promise<ProductModerationResult> {
  const note = input.note.trim();
  if (!input.productId || !note || !["approve", "reject"].includes(input.decision)) return { ok: false, reason: "missing_note" };
  await repository.review(input.adminId, input.productId, input.decision as ReviewDecision, note);
  logBusinessEvent(input.decision === "approve" ? "product.approved" : "product.rejected", { productId: input.productId });
  return { entityId: input.productId, ok: true };
}
export async function setProductSuspension(input: { adminId: string; note: string; productId: string; suspended: boolean }, repository: ProductRepository = getProductRepository()): Promise<ProductModerationResult> {
  const note = input.note.trim();
  if (!input.productId || !note) return { ok: false, reason: "missing_note" };
  await repository.setSuspended(input.adminId, input.productId, input.suspended, note);
  logBusinessEvent(input.suspended ? "product.suspended" : "product.resumed", { productId: input.productId });
  return { entityId: input.productId, ok: true };
}
function missingOptional(error: unknown) { const message = error instanceof Error ? error.message : ""; return message.includes("public.product_purchases") || message.includes("public.products"); }
function logMissing(operation: string, error: unknown) { logError("products.optional_marketplace_schema_missing", error, { operation }); }
