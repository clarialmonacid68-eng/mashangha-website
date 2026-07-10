import { describe, expect, it, vi } from "vitest";

import type { DomesticAuthRepository } from "@/lib/auth/repository";
import {
  registerEmailAccount,
  resendVerificationEmail,
  requestPasswordReset,
  resetPasswordWithToken,
  verifyEmailToken,
} from "@/lib/auth/service";

const sendAuthEmailMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/email", () => ({
  sendAuthEmail: sendAuthEmailMock,
}));

function createRepository(
  overrides: Partial<DomesticAuthRepository> = {},
): DomesticAuthRepository {
  return {
    consumeEmailTokenOnce: vi.fn().mockResolvedValue({ identityId: "user-1" }),
    createIdentityWithCustomerRole: vi.fn(),
    createSession: vi.fn(),
    findCurrentUserBySessionHash: vi.fn(),
    findIdentityByEmail: vi.fn().mockResolvedValue({
      email: "user@example.com",
      emailVerifiedAt: "2026-07-08T00:00:00.000Z",
      id: "user-1",
      passwordHash: "hash",
      status: "active",
    }),
    replaceEmailToken: vi.fn().mockResolvedValue({
      rawToken: "msh_verify_token",
      tokenHash: "token-hash",
    }),
    revokeSession: vi.fn(),
    revokeSessionsForIdentity: vi.fn(),
    updateIdentityEmailVerified: vi.fn(),
    updateIdentityPasswordHash: vi.fn(),
    ...overrides,
  };
}

describe("domestic auth token flow", () => {
  it("registers the identity and first verification token in one repository call", async () => {
    const repository = createRepository();

    await registerEmailAccount({
      email: "User@Example.com",
      origin: "https://www.mshcode.com",
      password: "New-Password-Aa1!",
      repository,
    });

    expect(repository.createIdentityWithCustomerRole).toHaveBeenCalledWith({
      email: "user@example.com",
      id: expect.any(String),
      passwordHash: expect.stringMatching(/^pbkdf2_sha256\$/),
      status: "pending_verification",
      verificationToken: {
        expiresAt: expect.any(String),
        tokenHash: expect.any(String),
      },
    });
    expect(repository.replaceEmailToken).not.toHaveBeenCalled();
    expect(sendAuthEmailMock).toHaveBeenCalledWith({
      kind: "verify",
      link: expect.stringContaining("/verify?token=msh_verify_"),
      to: "user@example.com",
    });
  });

  it("resending verification replaces the old unconsumed token", async () => {
    const repository = createRepository({
      findIdentityByEmail: vi.fn().mockResolvedValue({
        email: "user@example.com",
        emailVerifiedAt: null,
        id: "user-1",
        passwordHash: "hash",
        status: "pending_verification",
      }),
    });

    await resendVerificationEmail({
      email: "user@example.com",
      origin: "https://www.mshcode.com",
      repository,
    });

    expect(repository.replaceEmailToken).toHaveBeenCalledWith({
      expiresAt: expect.any(String),
      identityId: "user-1",
      purpose: "email_verification",
      tokenHash: expect.any(String),
    });
    expect(sendAuthEmailMock).toHaveBeenCalledWith({
      kind: "verify",
      link: expect.stringContaining("/verify?token=msh_verify_"),
      to: "user@example.com",
    });
  });

  it("requesting password reset replaces the old unconsumed reset token", async () => {
    const repository = createRepository();

    await requestPasswordReset({
      email: "user@example.com",
      origin: "https://www.mshcode.com",
      repository,
    });

    expect(repository.replaceEmailToken).toHaveBeenCalledWith({
      expiresAt: expect.any(String),
      identityId: "user-1",
      purpose: "password_reset",
      tokenHash: expect.any(String),
    });
    expect(sendAuthEmailMock).toHaveBeenCalledWith({
      kind: "reset",
      link: expect.stringContaining("/reset-password?token=msh_reset_"),
      to: "user@example.com",
    });
  });

  it("verifies email by consuming the token through one repository call", async () => {
    const repository = createRepository();

    await verifyEmailToken("msh_verify_token", { repository });

    expect(repository.consumeEmailTokenOnce).toHaveBeenCalledWith({
      purpose: "email_verification",
      tokenHash: expect.any(String),
    });
    expect(repository.updateIdentityEmailVerified).toHaveBeenCalledWith("user-1");
  });

  it("does not update email twice when token consumption fails the second time", async () => {
    const repository = createRepository({
      consumeEmailTokenOnce: vi
        .fn()
        .mockResolvedValueOnce({ identityId: "user-1" })
        .mockResolvedValueOnce(null),
    });

    await verifyEmailToken("msh_verify_token", { repository });
    await expect(
      verifyEmailToken("msh_verify_token", { repository }),
    ).rejects.toThrow("token_invalid_or_expired");

    expect(repository.updateIdentityEmailVerified).toHaveBeenCalledTimes(1);
  });

  it("resetting password consumes the token once and revokes old sessions", async () => {
    const repository = createRepository();

    await resetPasswordWithToken({
      password: "New-Password-Aa1!",
      repository,
      token: "msh_reset_token",
    });

    expect(repository.consumeEmailTokenOnce).toHaveBeenCalledWith({
      purpose: "password_reset",
      tokenHash: expect.any(String),
    });
    expect(repository.updateIdentityPasswordHash).toHaveBeenCalledWith(
      "user-1",
      expect.stringMatching(/^pbkdf2_sha256\$/),
    );
    expect(repository.revokeSessionsForIdentity).toHaveBeenCalledWith("user-1");
  });
});
