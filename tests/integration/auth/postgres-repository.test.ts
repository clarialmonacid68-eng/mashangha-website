// @vitest-environment node

import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { PostgresDomesticAuthRepository } from "@/lib/auth/repositories/postgres";

const cloneUrl = process.env.CLONE_DATABASE_URL;
const cloneDatabaseName = cloneUrl
  ? new URL(cloneUrl).pathname.replace(/^\//, "")
  : "";
const safeClone = /clone|test|dry_run/i.test(cloneDatabaseName);

if (cloneUrl && !safeClone) {
  throw new Error("refusing_non_clone_database_url");
}

const describeDatabase = safeClone ? describe : describe.skip;

describeDatabase("PostgreSQL domestic Auth lifecycle", () => {
  const pool = new Pool({ connectionString: cloneUrl, ssl: false });
  const repository = new PostgresDomesticAuthRepository(pool);
  const identityId = randomUUID();
  const email = `postgres-auth-${identityId}@example.invalid`;
  const firstPasswordHash = "pbkdf2_sha256$210000$firstsalt$firsthash";
  const resetPasswordHash = "pbkdf2_sha256$210000$resetsalt$resethash";
  const initialVerificationHash = `verify-initial-${identityId}`;
  const replacementVerificationHash = `verify-replacement-${identityId}`;
  const resetHash = `reset-${identityId}`;
  const firstSessionHash = `session-first-${identityId}`;
  const secondSessionHash = `session-second-${identityId}`;
  const staleSessionHash = `session-stale-${identityId}`;

  afterAll(async () => {
    await pool.query("delete from public.auth_identities where id = $1", [
      identityId,
    ]);
    await pool.end();
  });

  it("runs the complete domestic Auth lifecycle atomically", async () => {
    await repository.createIdentityWithCustomerRole({
      email,
      id: identityId,
      passwordHash: firstPasswordHash,
      status: "pending_verification",
      verificationToken: {
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        tokenHash: initialVerificationHash,
      },
    });

    const registration = await pool.query<{
      identity_count: string;
      profile_count: string;
      role_count: string;
    }>(
      `select
        (select count(*) from public.auth_identities where id = $1) as identity_count,
        (select count(*) from public.profiles where id = $1) as profile_count,
        (select count(*) from public.user_roles where user_id = $1 and role = 'customer') as role_count`,
      [identityId],
    );
    expect(registration.rows[0]).toEqual({
      identity_count: "1",
      profile_count: "1",
      role_count: "1",
    });

    await expect(
      repository.createIdentityWithCustomerRole({
        email,
        id: randomUUID(),
        passwordHash: firstPasswordHash,
        status: "pending_verification",
      }),
    ).rejects.toThrow("email_already_registered");

    await repository.replaceEmailToken({
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      identityId,
      purpose: "email_verification",
      tokenHash: replacementVerificationHash,
    });
    const activeVerificationTokens = await pool.query<{ count: string }>(
      `select count(*)
       from public.auth_email_tokens
       where identity_id = $1
         and purpose = 'email_verification'
         and consumed_at is null`,
      [identityId],
    );
    expect(Number(activeVerificationTokens.rows[0]?.count)).toBe(1);

    await expect(
      repository.verifyEmailWithToken({
        tokenHash: replacementVerificationHash,
      }),
    ).resolves.toEqual({ identityId });
    await expect(
      repository.verifyEmailWithToken({
        tokenHash: replacementVerificationHash,
      }),
    ).resolves.toBeNull();

    await expect(
      repository.createSession({
        expectedPasswordHash: firstPasswordHash,
        expiresAt: new Date(Date.now() + 2_592_000_000).toISOString(),
        identityId,
        sessionHash: firstSessionHash,
      }),
    ).resolves.toBe(true);
    const customer = await repository.findCurrentUserBySessionHash(
      firstSessionHash,
    );
    expect(customer).toMatchObject({
      developerReviewStatus: null,
      email,
      id: identityId,
      isSuspended: false,
      roles: ["customer"],
      status: "active",
    });

    await pool.query(
      "insert into public.user_roles (user_id, role) values ($1, 'developer')",
      [identityId],
    );
    await pool.query(
      "insert into public.developer_profiles (user_id, review_status) values ($1, 'approved')",
      [identityId],
    );
    const developer = await repository.findCurrentUserBySessionHash(
      firstSessionHash,
    );
    expect(developer?.roles).toEqual(
      expect.arrayContaining(["customer", "developer"]),
    );
    expect(developer?.developerReviewStatus).toBe("approved");

    await repository.revokeSession(firstSessionHash);
    await expect(
      repository.findCurrentUserBySessionHash(firstSessionHash),
    ).resolves.toBeNull();

    await repository.replaceEmailToken({
      expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
      identityId,
      purpose: "password_reset",
      tokenHash: resetHash,
    });
    await expect(
      repository.createSession({
        expectedPasswordHash: firstPasswordHash,
        expiresAt: new Date(Date.now() + 2_592_000_000).toISOString(),
        identityId,
        sessionHash: secondSessionHash,
      }),
    ).resolves.toBe(true);
    await expect(
      repository.resetPasswordWithToken({
        passwordHash: resetPasswordHash,
        tokenHash: resetHash,
      }),
    ).resolves.toEqual({ identityId });

    const resetState = await pool.query<{
      active_sessions: string;
      password_hash: string;
    }>(
      `select
        ai.password_hash,
        (select count(*) from public.auth_sessions s where s.identity_id = ai.id and s.revoked_at is null) as active_sessions
       from public.auth_identities ai
       where ai.id = $1`,
      [identityId],
    );
    expect(resetState.rows[0]).toEqual({
      active_sessions: "0",
      password_hash: resetPasswordHash,
    });
    await expect(
      repository.createSession({
        expectedPasswordHash: firstPasswordHash,
        expiresAt: new Date(Date.now() + 2_592_000_000).toISOString(),
        identityId,
        sessionHash: staleSessionHash,
      }),
    ).resolves.toBe(false);
    await expect(
      repository.resetPasswordWithToken({
        passwordHash: resetPasswordHash,
        tokenHash: resetHash,
      }),
    ).resolves.toBeNull();
  });
});
