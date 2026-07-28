import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const serviceClientMock = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/auth/server", () => ({
  createServiceClient: () => serviceClientMock,
}));

async function loadRepository() {
  vi.resetModules();
  const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
  return getDomesticAuthRepository();
}

describe("domestic auth repository transactions", () => {
  beforeEach(() => {
    vi.stubEnv("DATA_BACKEND", "supabase");
    serviceClientMock.from.mockReset();
    serviceClientMock.rpc.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("registers identity, profile, role, and first token through one transaction function", async () => {
    serviceClientMock.rpc.mockResolvedValue({
      data: [{ identity_id: "user-1" }],
      error: null,
    });
    const repository = await loadRepository();

    await repository.createIdentityWithCustomerRole({
      email: "user@example.com",
      id: "user-1",
      passwordHash: "pbkdf2_sha256$210000$salt$hash",
      status: "pending_verification",
      verificationToken: {
        expiresAt: "2026-07-09T00:00:00.000Z",
        tokenHash: "verify-token-hash",
      },
    });

    expect(serviceClientMock.rpc).toHaveBeenCalledWith(
      "create_domestic_identity_with_customer_role",
      {
        target_email: "user@example.com",
        target_identity_id: "user-1",
        target_password_hash: "pbkdf2_sha256$210000$salt$hash",
        target_status: "pending_verification",
        target_token_expires_at: "2026-07-09T00:00:00.000Z",
        target_verification_token_hash: "verify-token-hash",
      },
    );
    expect(serviceClientMock.from).not.toHaveBeenCalled();
  });

  it("maps duplicate email errors from the transaction function", async () => {
    serviceClientMock.rpc.mockResolvedValue({
      data: null,
      error: {
        code: "P0001",
        message: "email_already_registered:duplicate key value violates unique constraint",
      },
    });
    const repository = await loadRepository();

    await expect(
      repository.createIdentityWithCustomerRole({
        email: "user@example.com",
        id: "user-1",
        passwordHash: "pbkdf2_sha256$210000$salt$hash",
        status: "pending_verification",
      }),
    ).rejects.toThrow("email_already_registered");
  });

  it("replaces email tokens through the transaction function", async () => {
    serviceClientMock.rpc.mockResolvedValue({ data: null, error: null });
    const repository = await loadRepository();

    await repository.replaceEmailToken({
      expiresAt: "2026-07-09T00:00:00.000Z",
      identityId: "user-1",
      purpose: "password_reset",
      tokenHash: "reset-token-hash",
    });

    expect(serviceClientMock.rpc).toHaveBeenCalledWith(
      "replace_auth_email_token",
      {
        target_expires_at: "2026-07-09T00:00:00.000Z",
        target_identity_id: "user-1",
        target_purpose: "password_reset",
        target_token_hash: "reset-token-hash",
      },
    );
    expect(serviceClientMock.from).not.toHaveBeenCalled();
  });

  it("creates a session through the atomic function boundary", async () => {
    serviceClientMock.rpc.mockResolvedValue({ data: true, error: null });
    const repository = await loadRepository();

    await expect(
      repository.createSession({
        expectedPasswordHash: "pbkdf2_sha256$210000$salt$hash",
        expiresAt: "2026-08-10T00:00:00.000Z",
        identityId: "user-1",
        sessionHash: "session-hash",
      }),
    ).resolves.toBe(true);

    expect(serviceClientMock.rpc).toHaveBeenCalledWith(
      "create_domestic_session",
      {
        target_expected_password_hash: "pbkdf2_sha256$210000$salt$hash",
        target_expires_at: "2026-08-10T00:00:00.000Z",
        target_identity_id: "user-1",
        target_session_hash: "session-hash",
      },
    );
    expect(serviceClientMock.from).not.toHaveBeenCalled();
  });

  it("returns false when atomic session creation rejects the password hash", async () => {
    serviceClientMock.rpc.mockResolvedValue({ data: false, error: null });
    const repository = await loadRepository();

    await expect(
      repository.createSession({
        expectedPasswordHash: "pbkdf2_sha256$210000$salt$hash",
        expiresAt: "2026-08-10T00:00:00.000Z",
        identityId: "user-1",
        sessionHash: "session-hash",
      }),
    ).resolves.toBe(false);
  });

  it("verifies an email through the atomic function boundary", async () => {
    serviceClientMock.rpc.mockResolvedValue({
      data: [{ identity_id: "user-1" }],
      error: null,
    });
    const repository = await loadRepository();

    await expect(
      repository.verifyEmailWithToken({ tokenHash: "verify-token-hash" }),
    ).resolves.toEqual({ identityId: "user-1" });

    expect(serviceClientMock.rpc).toHaveBeenCalledWith(
      "verify_domestic_email_token",
      { target_token_hash: "verify-token-hash" },
    );
    expect(serviceClientMock.from).not.toHaveBeenCalled();
  });

  it("returns null when email verification consumes no token", async () => {
    serviceClientMock.rpc.mockResolvedValue({ data: [], error: null });
    const repository = await loadRepository();

    await expect(
      repository.verifyEmailWithToken({ tokenHash: "verify-token-hash" }),
    ).resolves.toBeNull();
  });

  it("resets a password through the atomic function boundary", async () => {
    serviceClientMock.rpc.mockResolvedValue({
      data: [{ identity_id: "user-1" }],
      error: null,
    });
    const repository = await loadRepository();

    await expect(
      repository.resetPasswordWithToken({
        passwordHash: "pbkdf2_sha256$210000$salt$hash",
        tokenHash: "reset-token-hash",
      }),
    ).resolves.toEqual({ identityId: "user-1" });

    expect(serviceClientMock.rpc).toHaveBeenCalledWith(
      "reset_domestic_password",
      {
        target_password_hash: "pbkdf2_sha256$210000$salt$hash",
        target_token_hash: "reset-token-hash",
      },
    );
    expect(serviceClientMock.from).not.toHaveBeenCalled();
  });

  it("looks up an identity by ID through the domestic repository contract", async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: {
        email: "user@example.com",
        email_verified_at: "2026-07-10T12:34:56.789Z",
        id: "user-1",
        password_hash: "hash",
        status: "active",
      },
      error: null,
    });
    const eq = vi.fn().mockReturnValue({ maybeSingle });
    const select = vi.fn().mockReturnValue({ eq });
    serviceClientMock.from.mockReturnValue({ select });
    const repository = await loadRepository();

    await expect(repository.findIdentityById("user-1")).resolves.toEqual({
      email: "user@example.com",
      emailVerifiedAt: "2026-07-10T12:34:56.789Z",
      id: "user-1",
      passwordHash: "hash",
      status: "active",
    });
    expect(serviceClientMock.from).toHaveBeenCalledWith("auth_identities");
    expect(select).toHaveBeenCalledWith(
      "id,email,password_hash,email_verified_at,status",
    );
    expect(eq).toHaveBeenCalledWith("id", "user-1");
  });

  it("changes passwords through the atomic function boundary", async () => {
    serviceClientMock.rpc.mockResolvedValue({ data: true, error: null });
    const repository = await loadRepository();

    await expect(
      repository.changePasswordAndRevokeSessions({
        expectedPasswordHash: "old-hash",
        identityId: "user-1",
        passwordHash: "new-hash",
      }),
    ).resolves.toBe(true);

    expect(serviceClientMock.rpc).toHaveBeenCalledWith(
      "change_domestic_password",
      {
        target_expected_password_hash: "old-hash",
        target_identity_id: "user-1",
        target_password_hash: "new-hash",
      },
    );
  });

  it("returns false when the atomic password change rejects the old hash", async () => {
    serviceClientMock.rpc.mockResolvedValue({ data: false, error: null });
    const repository = await loadRepository();

    await expect(
      repository.changePasswordAndRevokeSessions({
        expectedPasswordHash: "stale-hash",
        identityId: "user-1",
        passwordHash: "new-hash",
      }),
    ).resolves.toBe(false);
  });

  it("returns null when password reset consumes no token", async () => {
    serviceClientMock.rpc.mockResolvedValue({ data: [], error: null });
    const repository = await loadRepository();

    await expect(
      repository.resetPasswordWithToken({
        passwordHash: "pbkdf2_sha256$210000$salt$hash",
        tokenHash: "reset-token-hash",
      }),
    ).resolves.toBeNull();
  });

  it.each([
    [
      "register_failed",
      (repository: Awaited<ReturnType<typeof loadRepository>>) =>
        repository.createIdentityWithCustomerRole({
          email: "user@example.com",
          id: "user-1",
          passwordHash: "hash",
          status: "pending_verification",
        }),
    ],
    [
      "email_token_replace_failed",
      (repository: Awaited<ReturnType<typeof loadRepository>>) =>
        repository.replaceEmailToken({
          expiresAt: "2026-07-09T00:00:00.000Z",
          identityId: "user-1",
          purpose: "password_reset",
          tokenHash: "reset-token-hash",
        }),
    ],
    [
      "session_create_failed",
      (repository: Awaited<ReturnType<typeof loadRepository>>) =>
        repository.createSession({
          expectedPasswordHash: "hash",
          expiresAt: "2026-08-10T00:00:00.000Z",
          identityId: "user-1",
          sessionHash: "session-hash",
        }),
    ],
    [
      "password_reset_failed",
      (repository: Awaited<ReturnType<typeof loadRepository>>) =>
        repository.resetPasswordWithToken({
          passwordHash: "hash",
          tokenHash: "reset-token-hash",
        }),
    ],
    [
      "password_change_failed",
      (repository: Awaited<ReturnType<typeof loadRepository>>) =>
        repository.changePasswordAndRevokeSessions({
          expectedPasswordHash: "old-hash",
          identityId: "user-1",
          passwordHash: "new-hash",
        }),
    ],
    [
      "session_revoke_failed",
      (repository: Awaited<ReturnType<typeof loadRepository>>) =>
        repository.revokeSession("session-hash"),
    ],
    [
      "verify_email_failed",
      (repository: Awaited<ReturnType<typeof loadRepository>>) =>
        repository.verifyEmailWithToken({ tokenHash: "verify-token-hash" }),
    ],
  ] as const)("maps RPC errors to %s", async (prefix, invoke) => {
    serviceClientMock.rpc.mockResolvedValue({
      data: null,
      error: { message: "database unavailable" },
    });
    const repository = await loadRepository();

    await expect(invoke(repository)).rejects.toThrow(
      `${prefix}:database unavailable`,
    );
  });
});
