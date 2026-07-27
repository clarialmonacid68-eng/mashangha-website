import type { QueryResult, QueryResultRow } from "pg";

import type { AccountRole } from "@/lib/auth/guards";
import type {
  ChangePasswordInput,
  CreateIdentityInput,
  CreateSessionInput,
  DomesticAuthRepository,
  DomesticCurrentUser,
  DomesticIdentity,
  DomesticIdentityStatus,
  ReplaceEmailTokenInput,
} from "@/lib/auth/repository";
import { runPostgresOperation } from "@/lib/db/postgres/errors";
import { getPostgresPool } from "@/lib/db/postgres/pool";

export type PostgresQueryExecutor = {
  query<Row extends QueryResultRow = QueryResultRow>(
    sql: string,
    values?: unknown[],
  ): Promise<QueryResult<Row>>;
};

type IdentityRow = {
  email: string;
  email_verified_at: Date | string | null;
  id: string;
  password_hash: string;
  status: string;
};

type CurrentUserRow = {
  developer_review_status: string | null;
  email: string;
  id: string;
  is_suspended: boolean;
  roles: string[];
  status: string;
};

type IdentityIdRow = { identity_id: string };
type PasswordChangedRow = { changed: boolean };
type SessionCreatedRow = { created: boolean };

const findIdentityByEmailSql = `
select id, email, password_hash, email_verified_at, status
from public.auth_identities
where email = $1
limit 1
`;

const findIdentityByIdSql = `
select id, email, password_hash, email_verified_at, status
from public.auth_identities
where id = $1
limit 1
`;

const findCurrentUserBySessionHashSql = `
select
  ai.id,
  ai.email,
  ai.status,
  coalesce(p.is_suspended, false) as is_suspended,
  coalesce(
    array_agg(distinct ur.role::text) filter (where ur.role is not null),
    '{}'::text[]
  ) as roles,
  dp.review_status::text as developer_review_status
from public.auth_sessions s
join public.auth_identities ai on ai.id = s.identity_id
left join public.profiles p on p.id = ai.id
left join public.user_roles ur on ur.user_id = ai.id
left join public.developer_profiles dp on dp.user_id = ai.id
where s.session_hash = $1
  and s.revoked_at is null
  and s.expires_at > now()
group by ai.id, ai.email, ai.status, p.is_suspended, dp.review_status
limit 1
`;

export class PostgresDomesticAuthRepository
  implements DomesticAuthRepository
{
  constructor(private readonly db: PostgresQueryExecutor = getPostgresPool()) {}

  async changePasswordAndRevokeSessions(input: ChangePasswordInput) {
    return runPostgresOperation("auth_password_change", async () => {
      const result = await this.db.query<PasswordChangedRow>(
        "select public.change_domestic_password($1, $2, $3) as changed",
        [input.identityId, input.expectedPasswordHash, input.passwordHash],
      );

      return result.rows[0]?.changed === true;
    });
  }

  async createIdentityWithCustomerRole(input: CreateIdentityInput) {
    return runPostgresOperation("auth_register", async () => {
      await this.db.query(
        "select identity_id from public.create_domestic_identity_with_customer_role($1, $2, $3, $4, $5, $6)",
        [
          input.id,
          input.email,
          input.passwordHash,
          input.status,
          input.verificationToken?.tokenHash ?? null,
          input.verificationToken?.expiresAt ?? null,
        ],
      );
    });
  }

  async createSession(input: CreateSessionInput) {
    return runPostgresOperation("auth_session_create", async () => {
      const result = await this.db.query<SessionCreatedRow>(
        "select public.create_domestic_session($1, $2, $3, $4) as created",
        [
          input.identityId,
          input.sessionHash,
          input.expiresAt,
          input.expectedPasswordHash,
        ],
      );

      return result.rows[0]?.created === true;
    });
  }

  async findCurrentUserBySessionHash(sessionHash: string) {
    return runPostgresOperation("auth_session_lookup", async () => {
      const result = await this.db.query<CurrentUserRow>(
        findCurrentUserBySessionHashSql,
        [sessionHash],
      );

      return toCurrentUser(result.rows[0]);
    });
  }

  async findIdentityByEmail(email: string) {
    return runPostgresOperation("auth_identity_lookup", async () => {
      const result = await this.db.query<IdentityRow>(findIdentityByEmailSql, [
        email,
      ]);

      return toIdentity(result.rows[0]);
    });
  }

  async findIdentityById(identityId: string) {
    return runPostgresOperation("auth_identity_lookup", async () => {
      const result = await this.db.query<IdentityRow>(findIdentityByIdSql, [
        identityId,
      ]);

      return toIdentity(result.rows[0]);
    });
  }

  async replaceEmailToken(input: ReplaceEmailTokenInput) {
    return runPostgresOperation("auth_email_token_replace", async () => {
      await this.db.query(
        "select public.replace_auth_email_token($1, $2, $3, $4)",
        [input.identityId, input.purpose, input.tokenHash, input.expiresAt],
      );
    });
  }

  async resetPasswordWithToken(input: {
    passwordHash: string;
    tokenHash: string;
  }) {
    return runPostgresOperation("auth_password_reset", async () => {
      const result = await this.db.query<IdentityIdRow>(
        "select identity_id from public.reset_domestic_password($1, $2)",
        [input.tokenHash, input.passwordHash],
      );

      return toTokenConsumption(result.rows[0]);
    });
  }

  async revokeSession(sessionHash: string) {
    return runPostgresOperation("auth_session_revoke", async () => {
      await this.db.query("select public.revoke_auth_session($1)", [
        sessionHash,
      ]);
    });
  }

  async verifyEmailWithToken(input: { tokenHash: string }) {
    return runPostgresOperation("auth_email_verify", async () => {
      const result = await this.db.query<IdentityIdRow>(
        "select identity_id from public.verify_domestic_email_token($1)",
        [input.tokenHash],
      );

      return toTokenConsumption(result.rows[0]);
    });
  }
}

function toIdentity(row: IdentityRow | undefined): DomesticIdentity | null {
  return row
    ? {
        email: row.email,
        emailVerifiedAt:
          row.email_verified_at instanceof Date
            ? row.email_verified_at.toISOString()
            : row.email_verified_at,
        id: row.id,
        passwordHash: row.password_hash,
        status: toIdentityStatus(row.status),
      }
    : null;
}

function toCurrentUser(
  row: CurrentUserRow | undefined,
): DomesticCurrentUser | null {
  return row
    ? {
        developerReviewStatus: toReviewStatus(row.developer_review_status),
        email: row.email,
        id: row.id,
        isSuspended: row.is_suspended,
        roles: row.roles.filter(isAccountRole),
        status: toIdentityStatus(row.status),
      }
    : null;
}

function toTokenConsumption(row: IdentityIdRow | undefined) {
  return row ? { identityId: row.identity_id } : null;
}

function toIdentityStatus(status: string): DomesticIdentityStatus {
  return status === "disabled" || status === "pending_verification"
    ? status
    : "active";
}

function toReviewStatus(status: string | null) {
  return status === "approved" ||
    status === "draft" ||
    status === "pending" ||
    status === "rejected"
    ? status
    : null;
}

function isAccountRole(role: string): role is AccountRole {
  return role === "customer" || role === "developer" || role === "admin";
}
