import { createServiceClient } from "@/lib/auth/server";
import type { Database } from "@/lib/db/types";
import { SupabaseQuoteRepository } from "@/lib/domain/quotes/repositories/supabase";
import { PostgresQuoteRepository } from "@/lib/domain/quotes/repositories/postgres";

export type QuoteInput = {
  amountCents: number;
  deliveryDays: number;
  expiresAt: string;
  proposal: string;
};
export type QuoteRow = Database["public"]["Tables"]["quotes"]["Row"];
export type OrderRow = Database["public"]["Tables"]["orders"]["Row"];
export type CustomerDemandQuote = Pick<QuoteRow, "id" | "amount_cents" | "delivery_days" | "proposal" | "status" | "developer_id">;
export type DeveloperQuote = Pick<QuoteRow, "id" | "amount_cents" | "delivery_days" | "proposal" | "status" | "expires_at"> & { demands: { title: string | null } | null };

export type QuoteRepository = {
  create(actorId: string, demandId: string, input: QuoteInput): Promise<QuoteRow>;
  listDeveloper(developerId: string): Promise<DeveloperQuote[]>;
  listForCustomerDemand(demandId: string): Promise<CustomerDemandQuote[]>;
  selectForOrder(actorId: string, quoteId: string): Promise<OrderRow>;
};

let repository: QuoteRepository | null = null;
export function getQuoteRepository(): QuoteRepository {
  if (repository) return repository;
  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");
  if (backend === "supabase") {
    repository = new SupabaseQuoteRepository(createServiceClient());
    return repository;
  }
  if (backend === "postgres") {
    if (process.env.NODE_ENV === "production") throw new Error("postgres_business_not_ready_for_production");
    repository = new PostgresQuoteRepository();
    return repository;
  }
  throw new Error("data_backend_invalid");
}
