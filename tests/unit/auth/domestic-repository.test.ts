import { beforeEach, describe, expect, it, vi } from "vitest";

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
    serviceClientMock.from.mockReset();
    serviceClientMock.rpc.mockReset();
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

  it("revokes all sessions for an identity through the agreed function boundary", async () => {
    serviceClientMock.rpc.mockResolvedValue({ data: null, error: null });
    const repository = await loadRepository();

    await repository.revokeSessionsForIdentity("user-1");

    expect(serviceClientMock.rpc).toHaveBeenCalledWith(
      "revoke_identity_sessions",
      {
        target_identity_id: "user-1",
      },
    );
    expect(serviceClientMock.from).not.toHaveBeenCalled();
  });
});
