import type { PoolClient, QueryResult, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import { withTransaction } from "@/lib/db/postgres/transaction";
import { runDeveloperPostgresOperation } from "@/lib/domain/developers/errors";
import type {
  AdminDeveloper,
  DeveloperOwnProfile,
  DeveloperProfileRow,
  DeveloperRepository,
  DeveloperReviewDecision,
  PublicDeveloperDetail,
  PublicDeveloperListItem,
} from "@/lib/domain/developers/repository";
import type { DeveloperApplication } from "@/lib/domain/developers/schema";

type QueryExecutor = {
  query<Row extends QueryResultRow = QueryResultRow>(
    sql: string,
    values?: unknown[],
  ): Promise<QueryResult<Row>>;
};

type DeveloperDatabase = QueryExecutor & {
  connect(): Promise<Pick<PoolClient, "query" | "release">>;
};

type ActorRow = { id: string };

const ownProfileSql = `
select
  display_name, headline, city, bio, skills, service_scopes,
  starting_price_cents, portfolio_title, portfolio_description,
  portfolio_url, portfolio_image_url, contact, payout_subject_type,
  payout_subject_name, review_status, rejection_reason
from public.developer_profiles
where user_id = $1
limit 1
`;

const publicListSql = `
select user_id, headline, bio, skills
from public.developer_profiles
where review_status = 'approved'
order by reviewed_at desc nulls last
limit 24
`;

const publicDetailSql = `
select
  display_name, headline, city, bio, skills, service_scopes,
  portfolio_title, portfolio_description, portfolio_url,
  portfolio_image_url, hourly_rate_cents
from public.developer_profiles
where user_id = $1
  and review_status = 'approved'
limit 1
`;

const lockActorSql = `
select id
from public.profiles
where id = $1
  and not is_suspended
for update
`;

const insertDeveloperProfileSql = `
insert into public.developer_profiles (user_id, review_status)
values ($1, 'draft')
on conflict (user_id) do nothing
`;

const insertDeveloperRoleSql = `
insert into public.user_roles (user_id, role)
values ($1, 'developer')
on conflict (user_id, role) do nothing
`;

const submitApplicationSql = `
insert into public.developer_profiles (
  user_id, display_name, headline, city, bio, skills, service_scopes,
  starting_price_cents, hourly_rate_cents, portfolio_title,
  portfolio_description, portfolio_url, portfolio_image_url, contact,
  payout_subject_type, payout_subject_name, review_status, rejection_reason
)
values (
  $1, $2, $3, $4, $5, $6, $7,
  null, null, $8, $9, $10, $11, $12,
  $13, $14, 'pending', null
)
on conflict (user_id) do update set
  display_name = excluded.display_name,
  headline = excluded.headline,
  city = excluded.city,
  bio = excluded.bio,
  skills = excluded.skills,
  service_scopes = excluded.service_scopes,
  starting_price_cents = null,
  hourly_rate_cents = null,
  portfolio_title = excluded.portfolio_title,
  portfolio_description = excluded.portfolio_description,
  portfolio_url = excluded.portfolio_url,
  portfolio_image_url = excluded.portfolio_image_url,
  contact = excluded.contact,
  payout_subject_type = excluded.payout_subject_type,
  payout_subject_name = excluded.payout_subject_name,
  review_status = 'pending',
  rejection_reason = null
returning *
`;

export class PostgresDeveloperRepository implements DeveloperRepository {
  constructor(private readonly db: DeveloperDatabase = getPostgresPool()) {}

  async getOwnProfile(userId: string) {
    return runDeveloperPostgresOperation("developer_profile_own", async () => {
      const result = await this.db.query<DeveloperOwnProfile & QueryResultRow>(
        ownProfileSql,
        [userId],
      );
      return normalizeOwnProfile(result.rows[0]);
    });
  }

  async listPublic() {
    return runDeveloperPostgresOperation("developer_profile_public_list", async () => {
      const result = await this.db.query<PublicDeveloperListItem & QueryResultRow>(
        publicListSql,
      );
      return result.rows;
    });
  }

  async getPublicDetail(userId: string) {
    return runDeveloperPostgresOperation("developer_profile_public_detail", async () => {
      const result = await this.db.query<PublicDeveloperDetail & QueryResultRow>(
        publicDetailSql,
        [userId],
      );
      return normalizePublicDetail(result.rows[0]);
    });
  }

  async listAdmin(adminId: string) {
    return runDeveloperPostgresOperation("developer_admin_list", async () => {
      await requireAdmin(this.db, adminId);
      const result = await this.db.query<AdminDeveloper & QueryResultRow>(
        `select user_id,display_name,headline,bio,skills,review_status,rejection_reason,reviewed_at
         from public.developer_profiles
         order by updated_at desc
         limit 50`,
      );
      return result.rows;
    });
  }

  async reviewAdmin(
    adminId: string,
    developerId: string,
    decision: DeveloperReviewDecision,
    note: string,
  ) {
    return runDeveloperPostgresOperation("developer_admin_review", () =>
      withTransaction(this.db, async (client) => {
        await requireAdmin(client, adminId, true);
        const developer = (
          await client.query<
            { review_status: string; user_id: string } & QueryResultRow
          >(
            "select user_id,review_status from public.developer_profiles where user_id=$1 for update",
            [developerId],
          )
        ).rows[0];
        if (!developer) throw new Error("developer_not_found");
        if (developer.review_status !== "pending") {
          throw new Error("developer_review_state_invalid");
        }
        const approve = decision === "approve";
        await client.query(
          "update public.developer_profiles set review_status=$2::public.review_status,rejection_reason=$3,reviewed_at=now() where user_id=$1",
          [developerId, approve ? "approved" : "rejected", approve ? null : note],
        );
        await audit(client, adminId, `developer.${decision}`, developerId, {
          note,
        });
      }),
    );
  }

  async applyForRole(actorId: string) {
    return runDeveloperPostgresOperation("developer_role_apply", async () => {
      await withTransaction(this.db, async (client) => {
        await requireAvailableActor(client, actorId);
        await client.query(insertDeveloperProfileSql, [actorId]);
        await client.query(insertDeveloperRoleSql, [actorId]);
      });
    });
  }

  async submitApplication(
    actorId: string,
    application: DeveloperApplication,
  ) {
    return runDeveloperPostgresOperation("developer_application_submit", async () =>
      withTransaction(this.db, async (client) => {
        await requireAvailableActor(client, actorId);
        await client.query(insertDeveloperRoleSql, [actorId]);
        const result = await client.query<DeveloperProfileRow & QueryResultRow>(
          submitApplicationSql,
          [
            actorId,
            application.displayName,
            application.headline,
            application.city,
            application.bio,
            application.skills,
            application.serviceScopes,
            application.portfolio.title,
            application.portfolio.description,
            application.portfolio.url,
            application.portfolio.imageUrl,
            application.contact,
            application.payoutSubjectType,
            application.payoutSubjectName,
          ],
        );
        const profile = result.rows[0];
        if (!profile) throw new Error("developer_repository_failed");
        return profile;
      }),
    );
  }
}

async function requireAvailableActor(client: QueryExecutor, actorId: string) {
  const result = await client.query<ActorRow>(lockActorSql, [actorId]);
  if (!result.rows[0]) throw new Error("developer_actor_unavailable");
}

async function requireAdmin(
  client: QueryExecutor,
  adminId: string,
  lock = false,
) {
  const result = await client.query(
    `select admin_profile.id from public.profiles admin_profile join public.user_roles admin_role on admin_role.user_id=admin_profile.id and admin_role.role='admin' where admin_profile.id=$1 and not admin_profile.is_suspended ${lock ? "for update of admin_profile" : ""}`,
    [adminId],
  );
  if (!result.rows[0]) throw new Error("developer_admin_forbidden");
}

async function audit(
  client: QueryExecutor,
  actorId: string,
  action: string,
  developerId: string,
  metadata: Record<string, unknown>,
) {
  await client.query(
    "insert into public.audit_logs (actor_id,action,entity_type,entity_id,metadata) values ($1,$2,$3,$4,$5::jsonb)",
    [
      actorId,
      action,
      "developer_profile",
      developerId,
      JSON.stringify(metadata),
    ],
  );
}

function optionalSafeInteger(value: number | string | null) {
  if (value === null) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error("developer_numeric_value_invalid");
  }
  return parsed;
}

function normalizeOwnProfile(
  row: (DeveloperOwnProfile & QueryResultRow) | undefined,
): DeveloperOwnProfile | null {
  return row
    ? {
        ...row,
        starting_price_cents: optionalSafeInteger(row.starting_price_cents),
      }
    : null;
}

function normalizePublicDetail(
  row: (PublicDeveloperDetail & QueryResultRow) | undefined,
): PublicDeveloperDetail | null {
  return row
    ? {
        ...row,
        hourly_rate_cents: optionalSafeInteger(row.hourly_rate_cents),
      }
    : null;
}
