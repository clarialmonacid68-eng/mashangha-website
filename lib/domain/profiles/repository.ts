import type { Database } from "@/lib/db/types";
import { createServiceClient } from "@/lib/auth/server";
import { PostgresProfileRepository } from "@/lib/domain/profiles/repositories/postgres";
import { SupabaseProfileRepository } from "@/lib/domain/profiles/repositories/supabase";

export type AuthorizedAvatar = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  "avatar_path"
>;

export type ProfileRepository = {
  getAuthorizedAvatar(
    actorId: string,
    profileId: string,
  ): Promise<AuthorizedAvatar | null>;
};

let repository: ProfileRepository | null = null;

export function getProfileRepository(): ProfileRepository {
  if (repository) return repository;
  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");
  if (backend === "supabase") {
    repository = new SupabaseProfileRepository(createServiceClient());
    return repository;
  }
  if (backend === "postgres") {
    repository = new PostgresProfileRepository();
    return repository;
  }
  throw new Error("data_backend_invalid");
}
