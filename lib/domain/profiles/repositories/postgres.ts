import type { Pool, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import type { ProfileRepository } from "@/lib/domain/profiles/repository";

type Database = Pick<Pool, "query">;

export class PostgresProfileRepository implements ProfileRepository {
  constructor(private readonly db: Database = getPostgresPool()) {}

  async getAuthorizedAvatar(actorId: string, profileId: string) {
    const result = await this.db.query<{ avatar_path: string | null } & QueryResultRow>(
      `select target.avatar_path
       from public.profiles target
       join public.profiles actor on actor.id=$1 and not actor.is_suspended
       left join public.user_roles admin_role on admin_role.user_id=actor.id and admin_role.role='admin'
       where target.id=$2 and ($1=$2 or admin_role.user_id is not null)
       limit 1`,
      [actorId, profileId],
    );
    return result.rows[0] ?? null;
  }
}
