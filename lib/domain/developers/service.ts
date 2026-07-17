import type { SupabaseClient } from "@supabase/supabase-js";

import {
  parseDeveloperApplication,
  type DeveloperApplicationInput,
} from "@/lib/domain/developers/schema";
import type { Database } from "@/lib/db/types";

export type { DeveloperApplicationInput };

const OWN_PROFILE_COLUMNS =
  "display_name, headline, city, bio, skills, service_scopes, starting_price_cents, portfolio_title, portfolio_description, portfolio_url, portfolio_image_url, contact, payout_subject_type, payout_subject_name, review_status, rejection_reason";

const PUBLIC_DEVELOPER_LIST_COLUMNS = "user_id, headline, bio, skills";
const PUBLIC_DEVELOPER_DETAIL_COLUMNS =
  "display_name, headline, city, bio, skills, service_scopes, portfolio_title, portfolio_description, portfolio_url, portfolio_image_url, hourly_rate_cents";

type DeveloperProfileRow = Database["public"]["Tables"]["developer_profiles"]["Row"];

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

export async function getDeveloperOwnProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<DeveloperOwnProfile | null> {
  const { data, error } = await supabase
    .from("developer_profiles")
    .select(OWN_PROFILE_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data as DeveloperOwnProfile | null;
}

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

export async function listPublicDevelopers(
  supabase: SupabaseClient,
): Promise<PublicDeveloperListItem[]> {
  const { data, error } = await supabase
    .from("developer_profiles")
    .select(PUBLIC_DEVELOPER_LIST_COLUMNS)
    .eq("review_status", "approved")
    .order("reviewed_at", { ascending: false })
    .limit(24);

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []) as PublicDeveloperListItem[];
}

export async function getPublicDeveloperDetail(
  supabase: SupabaseClient,
  userId: string,
): Promise<PublicDeveloperDetail | null> {
  const { data, error } = await supabase
    .from("developer_profiles")
    .select(PUBLIC_DEVELOPER_DETAIL_COLUMNS)
    .eq("user_id", userId)
    .eq("review_status", "approved")
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data as PublicDeveloperDetail | null;
}

export async function applyForDeveloperRole(
  service: SupabaseClient<Database>,
  actorId: string,
) {
  const { error } = await service.rpc("apply_for_developer_as_actor", {
    target_actor_id: actorId,
  });

  if (error) {
    throw new Error(error.message);
  }
}

export async function submitDeveloperApplication(
  service: SupabaseClient<Database>,
  actorId: string,
  input: DeveloperApplicationInput,
) {
  const application = parseDeveloperApplication(input);
  const { data, error } = await service.rpc(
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

  if (error) {
    throw new Error(error.message);
  }

  return data;
}
