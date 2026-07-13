import { createServiceClient } from "@/lib/auth/server";
import type { Database } from "@/lib/db/types";
import { SupabaseDemandRepository } from "@/lib/domain/demands/repositories/supabase";
import { PostgresDemandRepository } from "@/lib/domain/demands/repositories/postgres";
import type {
  DemandFilters,
  parseDemandInput,
} from "@/lib/domain/demands/schema";

export type DemandRow = Database["public"]["Tables"]["demands"]["Row"];
export type ParsedDemandInput = ReturnType<typeof parseDemandInput>;
export type CustomerDemand = Pick<DemandRow, "id" | "title" | "description" | "status" | "created_at">;
export type DemandQuoteContext = Pick<DemandRow, "id" | "title" | "status">;
export type PublishedDemand = Pick<DemandRow, "id" | "title" | "description" | "project_type" | "cooperation_mode" | "budget_min_cents" | "budget_max_cents" | "expected_delivery_days" | "published_at">;
export type PublishedDemandDetail = Omit<PublishedDemand, "id">;
export type AdminDemand = Pick<
  DemandRow,
  | "created_at"
  | "customer_id"
  | "description"
  | "id"
  | "is_suspended"
  | "review_notes"
  | "status"
  | "title"
>;
export type DemandReviewDecision = "approve" | "reject";

export type DemandRepository = {
  close(actorId: string, demandId: string): Promise<DemandRow>;
  createDraft(actorId: string, input: ParsedDemandInput): Promise<DemandRow>;
  getCustomerQuoteContext(actorId: string, demandId: string): Promise<DemandQuoteContext | null>;
  getPublishedDetail(demandId: string): Promise<PublishedDemandDetail | null>;
  listCustomer(actorId: string): Promise<CustomerDemand[]>;
  listAdmin(adminId: string): Promise<AdminDemand[]>;
  listPublished(filters: DemandFilters): Promise<PublishedDemand[]>;
  markMatched(demandId: string): Promise<DemandRow>;
  publish(demandId: string): Promise<DemandRow>;
  reviewAdmin(
    adminId: string,
    demandId: string,
    decision: DemandReviewDecision,
    note: string,
  ): Promise<void>;
  setAdminSuspended(
    adminId: string,
    demandId: string,
    suspended: boolean,
    note: string,
  ): Promise<void>;
  submitForReview(actorId: string, demandId: string): Promise<DemandRow>;
  updateDraft(actorId: string, demandId: string, input: ParsedDemandInput): Promise<DemandRow>;
};

let repository: DemandRepository | null = null;

export function getDemandRepository(): DemandRepository {
  if (repository) return repository;
  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");
  if (backend === "supabase") {
    repository = new SupabaseDemandRepository(createServiceClient());
    return repository;
  }
  if (backend === "postgres") {
    if (process.env.NODE_ENV === "production") throw new Error("postgres_business_not_ready_for_production");
    repository = new PostgresDemandRepository();
    return repository;
  }
  throw new Error("data_backend_invalid");
}
