import type { SupabaseClient } from "@supabase/supabase-js";

import { createServiceClient } from "@/lib/auth/server";
import type { Database, Json } from "@/lib/db/types";
import type {
  DeveloperApplication,
} from "@/lib/domain/developers/schema";
import type {
  DeveloperOwnProfile,
  DeveloperProfileRow,
  DeveloperRepository,
  DeveloperReviewDecision,
  PublicDeveloperDetail,
  PublicDeveloperListItem,
} from "@/lib/domain/developers/repository";

const ownProfileColumns =
  "display_name, headline, city, bio, skills, service_scopes, starting_price_cents, portfolio_title, portfolio_description, portfolio_url, portfolio_image_url, contact, payout_subject_type, payout_subject_name, review_status, rejection_reason";
const publicListColumns = "user_id, headline, bio, skills";
const publicDetailColumns =
  "display_name, headline, city, bio, skills, service_scopes, portfolio_title, portfolio_description, portfolio_url, portfolio_image_url, hourly_rate_cents";

export class SupabaseDeveloperRepository implements DeveloperRepository {
  constructor(
    private readonly db: SupabaseClient<Database> = createServiceClient(),
  ) {}

  async getOwnProfile(userId: string): Promise<DeveloperOwnProfile | null> {
    const { data, error } = await this.db
      .from("developer_profiles")
      .select(ownProfileColumns)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data as DeveloperOwnProfile | null;
  }

  async listPublic(): Promise<PublicDeveloperListItem[]> {
    const { data, error } = await this.db
      .from("developer_profiles")
      .select(publicListColumns)
      .eq("review_status", "approved")
      .order("reviewed_at", { ascending: false })
      .limit(24);
    if (error) throw new Error(error.message);
    return (data ?? []) as PublicDeveloperListItem[];
  }

  async getPublicDetail(userId: string): Promise<PublicDeveloperDetail | null> {
    const { data, error } = await this.db
      .from("developer_profiles")
      .select(publicDetailColumns)
      .eq("user_id", userId)
      .eq("review_status", "approved")
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data as PublicDeveloperDetail | null;
  }

  async listAdmin(adminId: string) {
    await requireAdmin(this.db, adminId);
    const { data, error } = await this.db
      .from("developer_profiles")
      .select("user_id, display_name, headline, bio, skills, review_status, rejection_reason, reviewed_at")
      .order("updated_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async reviewAdmin(
    adminId: string,
    developerId: string,
    decision: DeveloperReviewDecision,
    note: string,
  ) {
    await requireAdmin(this.db, adminId);
    const approve = decision === "approve";
    const { error } = await this.db
      .from("developer_profiles")
      .update({
        rejection_reason: approve ? null : note,
        review_status: approve ? "approved" : "rejected",
        reviewed_at: new Date().toISOString(),
      })
      .eq("user_id", developerId);
    if (error) throw new Error(error.message);
    const { error: auditError } = await this.db.from("audit_logs").insert({
      action: `developer.${decision}`,
      actor_id: adminId,
      entity_id: developerId,
      entity_type: "developer_profile",
      metadata: { note } as Json,
    });
    if (auditError) throw new Error(auditError.message);
  }

  async applyForRole(actorId: string) {
    const { error } = await this.db.rpc("apply_for_developer_as_actor", {
      target_actor_id: actorId,
    });
    if (error) throw new Error(error.message);
  }

  async submitApplication(
    actorId: string,
    application: DeveloperApplication,
  ): Promise<DeveloperProfileRow> {
    const { data, error } = await this.db.rpc(
      "submit_developer_application_as_actor",
      {
        target_actor_id: actorId,
        target_bio: application.bio,
        target_city: application.city,
        target_contact: application.contact,
        target_display_name: application.displayName,
        target_headline: application.headline,
        target_payout_subject_name: application.payoutSubjectName,
        target_payout_subject_type: application.payoutSubjectType,
        target_portfolio_description: application.portfolio.description,
        target_portfolio_image_url: application.portfolio.imageUrl,
        target_portfolio_title: application.portfolio.title,
        target_portfolio_url: application.portfolio.url,
        target_service_scopes: application.serviceScopes,
        target_skills: application.skills,
      },
    );
    if (error) throw new Error(error.message);
    return data as DeveloperProfileRow;
  }
}

async function requireAdmin(
  db: SupabaseClient<Database>,
  adminId: string,
) {
  const { data, error } = await db
    .from("user_roles")
    .select("user_id")
    .eq("user_id", adminId)
    .eq("role", "admin")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("developer_admin_forbidden");
}
