import { createServiceClient } from "@/lib/auth/server";

import type { AuthTokenPurpose } from "@/lib/auth/domestic";
import type { AccountRole } from "@/lib/auth/guards";

export type DomesticIdentityStatus =
  | "active"
  | "disabled"
  | "pending_verification";

export type DomesticIdentity = {
  email: string;
  emailVerifiedAt: string | null;
  id: string;
  passwordHash: string;
  status: DomesticIdentityStatus;
};

export type DomesticCurrentUser = {
  developerReviewStatus: "approved" | "draft" | "pending" | "rejected" | null;
  email: string;
  id: string;
  isSuspended: boolean;
  roles: AccountRole[];
  status: DomesticIdentityStatus;
};

export type DomesticEmailTokenConsumption = {
  identityId: string;
};

export type ReplaceEmailTokenInput = {
  expiresAt: string;
  identityId: string;
  purpose: AuthTokenPurpose;
  tokenHash: string;
};

export type DomesticAuthRepository = {
  consumeEmailTokenOnce(input: {
    purpose: AuthTokenPurpose;
    tokenHash: string;
  }): Promise<DomesticEmailTokenConsumption | null>;
  createIdentityWithCustomerRole(input: {
    email: string;
    id: string;
    passwordHash: string;
    status: DomesticIdentityStatus;
    verificationToken?: {
      expiresAt: string;
      tokenHash: string;
    };
  }): Promise<void>;
  createSession(input: {
    expiresAt: string;
    identityId: string;
    sessionHash: string;
  }): Promise<void>;
  findCurrentUserBySessionHash(
    sessionHash: string,
  ): Promise<DomesticCurrentUser | null>;
  findIdentityByEmail(email: string): Promise<DomesticIdentity | null>;
  replaceEmailToken(input: ReplaceEmailTokenInput): Promise<void>;
  revokeSession(sessionHash: string): Promise<void>;
  revokeSessionsForIdentity(identityId: string): Promise<void>;
  updateIdentityEmailVerified(identityId: string): Promise<void>;
  updateIdentityPasswordHash(
    identityId: string,
    passwordHash: string,
  ): Promise<void>;
};

type DbError = {
  code?: string;
  message: string;
};

type MutationResult = Promise<{ error: DbError | null }>;
type SelectResult = Promise<{ data: unknown; error: DbError | null }>;
type RpcResult = Promise<{ data: unknown; error: DbError | null }>;

type SelectQuery = {
  eq(column: string, value: unknown): SelectQuery;
  gt(column: string, value: unknown): SelectQuery;
  in(column: string, values: readonly unknown[]): SelectQuery;
  is(column: string, value: unknown): SelectQuery;
  maybeSingle(): SelectResult;
  then<TResult1 = { data: unknown; error: DbError | null }, TResult2 = never>(
    onfulfilled?:
      | ((
          value: { data: unknown; error: DbError | null },
        ) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>;
};

type UpdateQuery = {
  eq(column: string, value: unknown): UpdateQuery;
  is(column: string, value: unknown): UpdateQuery;
  then<TResult1 = { error: DbError | null }, TResult2 = never>(
    onfulfilled?:
      | ((value: { error: DbError | null }) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>;
};

type TableQuery = {
  insert(values: Record<string, unknown> | Record<string, unknown>[]): MutationResult;
  select(columns: string): SelectQuery;
  update(values: Record<string, unknown>): UpdateQuery;
};

type TransitionDbClient = {
  from(table: string): TableQuery;
  rpc(name: string, args: Record<string, unknown>): RpcResult;
};

type IdentityRow = {
  email: string;
  email_verified_at: string | null;
  id: string;
  password_hash: string;
  status: string;
};

type SessionRow = {
  identity_id: string;
};

type RoleRow = {
  role: string;
};

type ProfileRow = {
  is_suspended: boolean | null;
};

type DeveloperProfileRow = {
  review_status: DomesticCurrentUser["developerReviewStatus"];
};

type ConsumeTokenRow = {
  identity_id: string;
};

const identitiesTable = "auth_identities";
const sessionsTable = "auth_sessions";

let repository: DomesticAuthRepository | null = null;

export function getDomesticAuthRepository() {
  repository ??= new SupabaseTransitionDomesticAuthRepository();
  return repository;
}

class SupabaseTransitionDomesticAuthRepository implements DomesticAuthRepository {
  async consumeEmailTokenOnce(input: {
    purpose: AuthTokenPurpose;
    tokenHash: string;
  }) {
    const db = createTransitionDbClient();
    const { data, error } = await db.rpc("consume_auth_email_token", {
      target_purpose: input.purpose,
      target_token_hash: input.tokenHash,
    });

    if (error) {
      throw new Error(`token_consume_failed:${error.message}`);
    }

    const token = normalizeSingleRow<ConsumeTokenRow>(data);
    return token ? { identityId: token.identity_id } : null;
  }

  async createIdentityWithCustomerRole(input: {
    email: string;
    id: string;
    passwordHash: string;
    status: DomesticIdentityStatus;
    verificationToken?: {
      expiresAt: string;
      tokenHash: string;
    };
  }) {
    const db = createTransitionDbClient();
    const { error } = await db.rpc("create_domestic_identity_with_customer_role", {
      target_email: input.email,
      target_identity_id: input.id,
      target_password_hash: input.passwordHash,
      target_status: input.status,
      target_token_expires_at: input.verificationToken?.expiresAt ?? null,
      target_verification_token_hash: input.verificationToken?.tokenHash ?? null,
    });

    if (isDuplicateEmailError(error)) {
      throw new Error("email_already_registered");
    }

    if (error) {
      throw new Error(`register_failed:${error.message}`);
    }
  }

  async createSession(input: {
    expiresAt: string;
    identityId: string;
    sessionHash: string;
  }) {
    const db = createTransitionDbClient();
    const { error } = await db.from(sessionsTable).insert({
      expires_at: input.expiresAt,
      identity_id: input.identityId,
      session_hash: input.sessionHash,
    });

    if (error) {
      throw new Error(`session_create_failed:${error.message}`);
    }
  }

  async findCurrentUserBySessionHash(sessionHash: string) {
    const db = createTransitionDbClient();
    const { data: sessionData, error: sessionError } = await db
      .from(sessionsTable)
      .select("identity_id")
      .eq("session_hash", sessionHash)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();

    if (sessionError) {
      throw new Error(`session_lookup_failed:${sessionError.message}`);
    }

    const session = sessionData as SessionRow | null;

    if (!session) {
      return null;
    }

    const identity = await this.findIdentityById(session.identity_id);

    if (!identity) {
      return null;
    }

    const [{ data: profileData, error: profileError }, { data: rolesData, error: rolesError }, { data: developerData, error: developerError }] =
      await Promise.all([
        db
          .from("profiles")
          .select("is_suspended")
          .eq("id", identity.id)
          .maybeSingle(),
        db.from("user_roles").select("role").eq("user_id", identity.id),
        db
          .from("developer_profiles")
          .select("review_status")
          .eq("user_id", identity.id)
          .maybeSingle(),
      ]);

    if (profileError) {
      throw new Error(`profile_lookup_failed:${profileError.message}`);
    }

    if (rolesError) {
      throw new Error(`roles_lookup_failed:${rolesError.message}`);
    }

    if (developerError) {
      throw new Error(`developer_profile_lookup_failed:${developerError.message}`);
    }

    const roles = toRoleRows(rolesData).map((row) => row.role).filter(isAccountRole);
    const profile = profileData as ProfileRow | null;
    const developerProfile = developerData as DeveloperProfileRow | null;

    return {
      developerReviewStatus: developerProfile?.review_status ?? null,
      email: identity.email,
      id: identity.id,
      isSuspended: profile?.is_suspended ?? false,
      roles,
      status: identity.status,
    };
  }

  async findIdentityByEmail(email: string) {
    const db = createTransitionDbClient();
    const { data, error } = await db
      .from(identitiesTable)
      .select("id,email,password_hash,email_verified_at,status")
      .eq("email", email)
      .maybeSingle();

    if (error) {
      throw new Error(`identity_lookup_failed:${error.message}`);
    }

    return toIdentity(data);
  }

  async replaceEmailToken(input: ReplaceEmailTokenInput) {
    const db = createTransitionDbClient();
    const { error } = await db.rpc("replace_auth_email_token", {
      target_expires_at: input.expiresAt,
      target_identity_id: input.identityId,
      target_purpose: input.purpose,
      target_token_hash: input.tokenHash,
    });

    if (error) {
      throw new Error(`email_token_replace_failed:${error.message}`);
    }
  }

  async revokeSession(sessionHash: string) {
    const db = createTransitionDbClient();
    const { error } = await db.rpc("revoke_auth_session", {
      target_session_hash: sessionHash,
    });

    if (error) {
      throw new Error(`session_revoke_failed:${error.message}`);
    }
  }

  async revokeSessionsForIdentity(identityId: string) {
    const db = createTransitionDbClient();
    const { error } = await db.rpc("revoke_identity_sessions", {
      target_identity_id: identityId,
    });

    if (error) {
      throw new Error(`session_revoke_failed:${error.message}`);
    }
  }

  async updateIdentityEmailVerified(identityId: string) {
    const db = createTransitionDbClient();
    const now = new Date().toISOString();
    const { error } = await db
      .from(identitiesTable)
      .update({
        email_verified_at: now,
        status: "active",
        updated_at: now,
      })
      .eq("id", identityId);

    if (error) {
      throw new Error(`verify_email_failed:${error.message}`);
    }
  }

  async updateIdentityPasswordHash(identityId: string, passwordHash: string) {
    const db = createTransitionDbClient();
    const { error } = await db
      .from(identitiesTable)
      .update({
        password_hash: passwordHash,
        updated_at: new Date().toISOString(),
      })
      .eq("id", identityId);

    if (error) {
      throw new Error(`password_reset_failed:${error.message}`);
    }
  }

  private async findIdentityById(identityId: string) {
    const db = createTransitionDbClient();
    const { data, error } = await db
      .from(identitiesTable)
      .select("id,email,password_hash,email_verified_at,status")
      .eq("id", identityId)
      .maybeSingle();

    if (error) {
      throw new Error(`identity_lookup_failed:${error.message}`);
    }

    return toIdentity(data);
  }
}

function createTransitionDbClient() {
  return createServiceClient() as unknown as TransitionDbClient;
}

function normalizeSingleRow<T>(data: unknown) {
  if (Array.isArray(data)) {
    return (data[0] as T | undefined) ?? null;
  }

  return (data as T | null) ?? null;
}

function toIdentity(data: unknown): DomesticIdentity | null {
  const row = data as IdentityRow | null;

  if (!row) {
    return null;
  }

  return {
    email: row.email,
    emailVerifiedAt: row.email_verified_at,
    id: row.id,
    passwordHash: row.password_hash,
    status: toIdentityStatus(row.status),
  };
}

function toIdentityStatus(status: string): DomesticIdentityStatus {
  return status === "disabled" || status === "pending_verification"
    ? status
    : "active";
}

function toRoleRows(data: unknown) {
  return Array.isArray(data) ? (data as RoleRow[]) : [];
}

function isAccountRole(role: string): role is AccountRole {
  return role === "customer" || role === "developer" || role === "admin";
}

function isDuplicateEmailError(error: DbError | null) {
  return Boolean(
    error &&
      (error.code === "23505" ||
        error.message.includes("email_already_registered")),
  );
}
