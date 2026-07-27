import { PostgresDomesticAuthRepository } from "@/lib/auth/repositories/postgres";
import { SupabaseTransitionDomesticAuthRepository } from "@/lib/auth/repositories/supabase";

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

export type CreateIdentityInput = {
  email: string;
  id: string;
  passwordHash: string;
  status: DomesticIdentityStatus;
  verificationToken?: {
    expiresAt: string;
    tokenHash: string;
  };
};

export type CreateSessionInput = {
  expectedPasswordHash: string;
  expiresAt: string;
  identityId: string;
  sessionHash: string;
};

export type ChangePasswordInput = {
  expectedPasswordHash: string;
  identityId: string;
  passwordHash: string;
};

export type ReplaceEmailTokenInput = {
  expiresAt: string;
  identityId: string;
  purpose: AuthTokenPurpose;
  tokenHash: string;
};

export type DomesticAuthRepository = {
  changePasswordAndRevokeSessions(
    input: ChangePasswordInput,
  ): Promise<boolean>;
  createIdentityWithCustomerRole(input: CreateIdentityInput): Promise<void>;
  createSession(input: CreateSessionInput): Promise<boolean>;
  findCurrentUserBySessionHash(
    sessionHash: string,
  ): Promise<DomesticCurrentUser | null>;
  findIdentityById(identityId: string): Promise<DomesticIdentity | null>;
  findIdentityByEmail(email: string): Promise<DomesticIdentity | null>;
  replaceEmailToken(input: ReplaceEmailTokenInput): Promise<void>;
  resetPasswordWithToken(input: {
    passwordHash: string;
    tokenHash: string;
  }): Promise<DomesticEmailTokenConsumption | null>;
  revokeSession(sessionHash: string): Promise<void>;
  verifyEmailWithToken(input: {
    tokenHash: string;
  }): Promise<DomesticEmailTokenConsumption | null>;
};

let repository: DomesticAuthRepository | null = null;

export function getDomesticAuthRepository() {
  if (repository) return repository;

  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");

  if (backend === "supabase") {
    repository = new SupabaseTransitionDomesticAuthRepository();
    return repository;
  }

  if (backend === "postgres") {
    repository = new PostgresDomesticAuthRepository();
    return repository;
  }

  throw new Error("data_backend_invalid");
}
