import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/types";
import type { ProfileRepository } from "@/lib/domain/profiles/repository";

export class SupabaseProfileRepository implements ProfileRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  async getAuthorizedAvatar(actorId: string, profileId: string) {
    const { data: actor, error: actorError } = await this.db
      .from("profiles")
      .select("id")
      .eq("id", actorId)
      .eq("is_suspended", false)
      .maybeSingle();
    if (actorError) throw new Error(actorError.message);
    if (!actor) return null;

    if (actorId !== profileId) {
      const { data: role, error: roleError } = await this.db
        .from("user_roles")
        .select("user_id")
        .eq("user_id", actorId)
        .eq("role", "admin")
        .maybeSingle();
      if (roleError) throw new Error(roleError.message);
      if (!role) return null;
    }

    const { data, error } = await this.db
      .from("profiles")
      .select("avatar_path")
      .eq("id", profileId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }
}
