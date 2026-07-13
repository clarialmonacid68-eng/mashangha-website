import { PostgresDeveloperRepository } from "@/lib/domain/developers/repositories/postgres";
import { SupabaseDeveloperRepository } from "@/lib/domain/developers/repositories/supabase";

import type { Database } from "@/lib/db/types";
import type { DeveloperApplication } from "@/lib/domain/developers/schema";

export type DeveloperProfileRow =
  Database["public"]["Tables"]["developer_profiles"]["Row"];

export type DeveloperOwnProfile = Pick<
  DeveloperProfileRow,
  | "bio"
  | "city"
  | "contact"
  | "display_name"
  | "headline"
  | "payout_subject_name"
  | "payout_subject_type"
  | "portfolio_description"
  | "portfolio_image_url"
  | "portfolio_title"
  | "portfolio_url"
  | "rejection_reason"
  | "review_status"
  | "service_scopes"
  | "skills"
  | "starting_price_cents"
>;

export type PublicDeveloperListItem = Pick<
  DeveloperProfileRow,
  "bio" | "headline" | "skills" | "user_id"
>;

export type PublicDeveloperDetail = Pick<
  DeveloperProfileRow,
  | "bio"
  | "city"
  | "display_name"
  | "headline"
  | "hourly_rate_cents"
  | "portfolio_description"
  | "portfolio_image_url"
  | "portfolio_title"
  | "portfolio_url"
  | "service_scopes"
  | "skills"
>;

export type AdminDeveloper = Pick<
  DeveloperProfileRow,
  | "bio"
  | "display_name"
  | "headline"
  | "rejection_reason"
  | "review_status"
  | "reviewed_at"
  | "skills"
  | "user_id"
>;
export type DeveloperReviewDecision = "approve" | "reject";

export type DeveloperRepository = {
  applyForRole(actorId: string): Promise<void>;
  getOwnProfile(userId: string): Promise<DeveloperOwnProfile | null>;
  getPublicDetail(userId: string): Promise<PublicDeveloperDetail | null>;
  listAdmin(adminId: string): Promise<AdminDeveloper[]>;
  listPublic(): Promise<PublicDeveloperListItem[]>;
  reviewAdmin(
    adminId: string,
    developerId: string,
    decision: DeveloperReviewDecision,
    note: string,
  ): Promise<void>;
  submitApplication(
    actorId: string,
    application: DeveloperApplication,
  ): Promise<DeveloperProfileRow>;
};

let repository: DeveloperRepository | null = null;

export function getDeveloperRepository(): DeveloperRepository {
  if (repository) return repository;

  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");
  if (backend === "supabase") {
    repository = new SupabaseDeveloperRepository();
    return repository;
  }
  if (backend === "postgres") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("postgres_business_not_ready_for_production");
    }
    repository = new PostgresDeveloperRepository();
    return repository;
  }
  throw new Error("data_backend_invalid");
}
