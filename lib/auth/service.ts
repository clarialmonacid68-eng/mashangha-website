import crypto from "node:crypto";

import {
  assertPasswordPolicy,
  createPasswordHash,
  createTokenPair,
  hashToken,
  normalizeEmail,
  verifyPassword,
} from "@/lib/auth/domestic";
import { sendAuthEmail } from "@/lib/auth/email";
import {
  getDomesticAuthRepository,
  type DomesticAuthRepository,
  type DomesticIdentity,
} from "@/lib/auth/repository";

type RepositoryOption = {
  repository?: DomesticAuthRepository;
};

export async function registerEmailAccount(input: {
  email: string;
  origin: string;
  password: string;
  repository?: DomesticAuthRepository;
}) {
  const repository = resolveRepository(input);
  const email = normalizeEmail(input.email);
  const passwordHash = await createPasswordHash(input.password);
  const identityId = crypto.randomUUID();
  const tokenPair = createTokenPair("email_verification");

  await repository.createIdentityWithCustomerRole({
    email,
    id: identityId,
    passwordHash,
    status: "pending_verification",
    verificationToken: {
      expiresAt: hoursFromNow(24),
      tokenHash: tokenPair.tokenHash,
    },
  });

  await sendAuthEmail({
    kind: "verify",
    link: `${input.origin}/verify?token=${encodeURIComponent(tokenPair.rawToken)}`,
    to: email,
  });

  return { email, identityId };
}

export async function resendVerificationEmail(input: {
  email: string;
  origin: string;
  repository?: DomesticAuthRepository;
}) {
  const repository = resolveRepository(input);
  const email = normalizeEmail(input.email);
  const identity = await repository.findIdentityByEmail(email);

  if (
    !identity ||
    identity.emailVerifiedAt ||
    identity.status !== "pending_verification"
  ) {
    return;
  }

  await replaceVerificationToken({
    email,
    identityId: identity.id,
    origin: input.origin,
    repository,
  });
}

export async function verifyEmailToken(
  rawToken: string,
  options: RepositoryOption = {},
) {
  const repository = resolveRepository(options);
  const token = await repository.verifyEmailWithToken({
    tokenHash: hashToken(rawToken),
  });

  if (!token) {
    throw new Error("token_invalid_or_expired");
  }

  return { identityId: token.identityId };
}

export async function loginEmailAccount(input: {
  email: string;
  password: string;
  repository?: DomesticAuthRepository;
}) {
  const repository = resolveRepository(input);
  const email = normalizeEmail(input.email);
  const identity = await repository.findIdentityByEmail(email);

  if (!identity) {
    throw new Error("invalid_credentials");
  }

  assertLoginAllowed(identity);

  const passwordMatches = await verifyPassword(input.password, identity.passwordHash);

  if (!passwordMatches) {
    throw new Error("invalid_credentials");
  }

  const rawSessionToken = `msh_sess_${crypto.randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30);

  const sessionCreated = await repository.createSession({
    expectedPasswordHash: identity.passwordHash,
    expiresAt: expiresAt.toISOString(),
    identityId: identity.id,
    sessionHash: hashToken(rawSessionToken),
  });

  if (!sessionCreated) {
    throw new Error("invalid_credentials");
  }

  return {
    email: identity.email,
    identityId: identity.id,
    rawSessionToken,
  };
}

export async function requestPasswordReset(input: {
  email: string;
  origin: string;
  repository?: DomesticAuthRepository;
}) {
  const repository = resolveRepository(input);
  const email = normalizeEmail(input.email);
  const identity = await repository.findIdentityByEmail(email);

  if (!identity?.emailVerifiedAt || identity.status !== "active") {
    return;
  }

  const tokenPair = createTokenPair("password_reset");

  await repository.replaceEmailToken({
    expiresAt: minutesFromNow(30),
    identityId: identity.id,
    purpose: "password_reset",
    tokenHash: tokenPair.tokenHash,
  });

  await sendAuthEmail({
    kind: "reset",
    link: `${input.origin}/reset-password?token=${encodeURIComponent(tokenPair.rawToken)}`,
    to: email,
  });
}

export async function resetPasswordWithToken(input: {
  password: string;
  token: string;
  repository?: DomesticAuthRepository;
}) {
  const repository = resolveRepository(input);

  assertPasswordPolicy(input.password);
  const passwordHash = await createPasswordHash(input.password);

  const token = await repository.resetPasswordWithToken({
    passwordHash,
    tokenHash: hashToken(input.token),
  });

  if (!token) {
    throw new Error("token_invalid_or_expired");
  }
}

export async function changePasswordForAuthenticatedIdentity(input: {
  currentPassword: string;
  identityId: string;
  newPassword: string;
  repository?: DomesticAuthRepository;
}) {
  const repository = resolveRepository(input);
  const identity = await repository.findIdentityById(input.identityId);

  if (!identity) {
    throw new Error("invalid_credentials");
  }

  if (identity.status !== "active") {
    throw new Error("account_disabled");
  }

  const currentPasswordMatches = await verifyPassword(
    input.currentPassword,
    identity.passwordHash,
  );

  if (!currentPasswordMatches) {
    throw new Error("current_password_invalid");
  }

  assertPasswordPolicy(input.newPassword);

  const newPasswordMatchesCurrentPassword = await verifyPassword(
    input.newPassword,
    identity.passwordHash,
  );

  if (newPasswordMatchesCurrentPassword) {
    throw new Error("new_password_matches_current");
  }

  const passwordHash = await createPasswordHash(input.newPassword);
  const changed = await repository.changePasswordAndRevokeSessions({
    expectedPasswordHash: identity.passwordHash,
    identityId: identity.id,
    passwordHash,
  });

  if (!changed) {
    throw new Error("current_password_invalid");
  }
}

function resolveRepository(options: RepositoryOption) {
  return options.repository ?? getDomesticAuthRepository();
}

async function replaceVerificationToken(input: {
  email: string;
  identityId: string;
  origin: string;
  repository: DomesticAuthRepository;
}) {
  const tokenPair = createTokenPair("email_verification");

  await input.repository.replaceEmailToken({
    expiresAt: hoursFromNow(24),
    identityId: input.identityId,
    purpose: "email_verification",
    tokenHash: tokenPair.tokenHash,
  });

  await sendAuthEmail({
    kind: "verify",
    link: `${input.origin}/verify?token=${encodeURIComponent(tokenPair.rawToken)}`,
    to: input.email,
  });
}

function assertLoginAllowed(identity: DomesticIdentity) {
  if (!identity.emailVerifiedAt) {
    throw new Error("email_not_verified");
  }

  if (identity.status !== "active") {
    throw new Error("account_disabled");
  }
}

function hoursFromNow(hours: number) {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

function minutesFromNow(minutes: number) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}
