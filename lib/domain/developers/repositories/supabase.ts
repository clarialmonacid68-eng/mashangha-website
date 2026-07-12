import type { SupabaseClient } from "@supabase/supabase-js";

import { createServiceClient } from "@/lib/auth/server";
import type { Database } from "@/lib/db/types";
import type {
  DeveloperApplication,
} from "@/lib/domain/developers/schema";
import type {
  DeveloperOwnProfile,
  DeveloperProfileRow,
  DeveloperRepository,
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
