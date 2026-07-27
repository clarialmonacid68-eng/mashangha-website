import { beforeEach, describe, expect, it, vi } from "vitest";

import { createPasswordHash } from "@/lib/auth/domestic";
import type { DomesticAuthRepository } from "@/lib/auth/repository";
import {
  changePasswordForAuthenticatedIdentity,
  loginEmailAccount,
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

beforeEach(() => {
  sendAuthEmailMock.mockReset();
});

function createRepository(
  overrides: Partial<DomesticAuthRepository> = {},
): DomesticAuthRepository {
  return {
    changePasswordAndRevokeSessions: vi.fn().mockResolvedValue(true),
    createIdentityWithCustomerRole: vi.fn(),
    createSession: vi.fn().mockResolvedValue(true),
    findCurrentUserBySessionHash: vi.fn(),
    findIdentityById: vi.fn().mockResolvedValue({
      email: "user@example.com",
      emailVerifiedAt: "2026-07-08T00:00:00.000Z",
      id: "user-1",
      passwordHash: "hash",
      status: "active",
    }),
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
    resetPasswordWithToken: vi.fn().mockResolvedValue({ identityId: "user-1" }),
    verifyEmailWithToken: vi.fn().mockResolvedValue({ identityId: "user-1" }),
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

  it.each([
    {
      label: "disabled",
      status: "disabled" as const,
    },
    {
      label: "already active",
      status: "active" as const,
    },
  ])("does not resend verification for a $label identity", async ({ status }) => {
    const repository = createRepository({
      findIdentityByEmail: vi.fn().mockResolvedValue({
        email: "user@example.com",
        emailVerifiedAt: null,
        id: "user-1",
        passwordHash: "hash",
        status,
      }),
    });

    await resendVerificationEmail({
      email: "user@example.com",
      origin: "https://www.mshcode.com",
      repository,
    });

    expect(repository.replaceEmailToken).not.toHaveBeenCalled();
    expect(sendAuthEmailMock).not.toHaveBeenCalled();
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

    expect(repository.verifyEmailWithToken).toHaveBeenCalledWith({
      tokenHash: expect.any(String),
    });
  });

  it("rejects a second verification attempt after atomic token consumption", async () => {
    const verifyEmailWithToken = vi
      .fn()
      .mockResolvedValueOnce({ identityId: "user-1" })
      .mockResolvedValueOnce(null);
    const repository = createRepository({ verifyEmailWithToken });

    await verifyEmailToken("msh_verify_token", { repository });
    await expect(
      verifyEmailToken("msh_verify_token", { repository }),
    ).rejects.toThrow("token_invalid_or_expired");

    expect(verifyEmailWithToken).toHaveBeenCalledTimes(2);
  });

  it("resets the password through one atomic repository call", async () => {
    const repository = createRepository();

    await resetPasswordWithToken({
      password: "New-Password-Aa1!",
      repository,
      token: "msh_reset_token",
    });

    expect(repository.resetPasswordWithToken).toHaveBeenCalledWith({
      passwordHash: expect.stringMatching(/^pbkdf2_sha256\$/),
      tokenHash: expect.any(String),
    });
  });

  it("rejects a second password reset attempt after atomic token consumption", async () => {
    const repositoryResetPasswordWithToken = vi
      .fn()
      .mockResolvedValueOnce({ identityId: "user-1" })
      .mockResolvedValueOnce(null);
    const repository = createRepository({
      resetPasswordWithToken: repositoryResetPasswordWithToken,
    });
    const input = {
      password: "New-Password-Aa1!",
      repository,
      token: "msh_reset_token",
    };

    await resetPasswordWithToken(input);
    await expect(resetPasswordWithToken(input)).rejects.toThrow(
      "token_invalid_or_expired",
    );

    expect(repositoryResetPasswordWithToken).toHaveBeenCalledTimes(2);
  });

  it("creates a session only when the verified password hash still matches", async () => {
    const password = "Valid-Password-Aa1!";
    const identity = {
      email: "user@example.com",
      emailVerifiedAt: "2026-07-08T00:00:00.000Z",
      id: "user-1",
      passwordHash: await createPasswordHash(password),
      status: "active" as const,
    };
    const repository = createRepository({
      findIdentityByEmail: vi.fn().mockResolvedValue(identity),
    });

    await loginEmailAccount({
      email: identity.email,
      password,
      repository,
    });

    expect(repository.createSession).toHaveBeenCalledWith({
      expectedPasswordHash: identity.passwordHash,
      expiresAt: expect.any(String),
      identityId: identity.id,
      sessionHash: expect.any(String),
    });
  });

  it("rejects login when atomic session creation finds a changed password hash", async () => {
    const password = "Valid-Password-Aa1!";
    const identity = {
      email: "user@example.com",
      emailVerifiedAt: "2026-07-08T00:00:00.000Z",
      id: "user-1",
      passwordHash: await createPasswordHash(password),
      status: "active" as const,
    };
    const repository = createRepository({
      createSession: vi.fn().mockResolvedValue(false),
      findIdentityByEmail: vi.fn().mockResolvedValue(identity),
    });

    await expect(
      loginEmailAccount({ email: identity.email, password, repository }),
    ).rejects.toThrow("invalid_credentials");
  });

  it("changes a signed-in identity password through one atomic repository call", async () => {
    const currentPassword = "Current-Password-Aa1!";
    const passwordHash = await createPasswordHash(currentPassword);
    const repository = createRepository({
      findIdentityById: vi.fn().mockResolvedValue({
        email: "user@example.com",
        emailVerifiedAt: "2026-07-08T00:00:00.000Z",
        id: "user-1",
        passwordHash,
        status: "active",
      }),
    });

    await changePasswordForAuthenticatedIdentity({
      currentPassword,
      identityId: "user-1",
      newPassword: "New-Password-Aa1!",
      repository,
    });

    expect(repository.changePasswordAndRevokeSessions).toHaveBeenCalledWith({
      expectedPasswordHash: passwordHash,
      identityId: "user-1",
      passwordHash: expect.stringMatching(/^pbkdf2_sha256\$/),
    });
    expect(sendAuthEmailMock).not.toHaveBeenCalled();
  });

  it("rejects a wrong current password before changing sessions", async () => {
    const repository = createRepository({
      findIdentityById: vi.fn().mockResolvedValue({
        email: "user@example.com",
        emailVerifiedAt: "2026-07-08T00:00:00.000Z",
        id: "user-1",
        passwordHash: await createPasswordHash("Current-Password-Aa1!"),
        status: "active",
      }),
    });

    await expect(
      changePasswordForAuthenticatedIdentity({
        currentPassword: "Wrong-Password-Aa1!",
        identityId: "user-1",
        newPassword: "New-Password-Aa1!",
        repository,
      }),
    ).rejects.toThrow("current_password_invalid");
    expect(repository.changePasswordAndRevokeSessions).not.toHaveBeenCalled();
  });

  it("rejects disabled identities before checking their password", async () => {
    const repository = createRepository({
      findIdentityById: vi.fn().mockResolvedValue({
        email: "user@example.com",
        emailVerifiedAt: "2026-07-08T00:00:00.000Z",
        id: "user-1",
        passwordHash: "not-used",
        status: "disabled",
      }),
    });

    await expect(
      changePasswordForAuthenticatedIdentity({
        currentPassword: "Current-Password-Aa1!",
        identityId: "user-1",
        newPassword: "New-Password-Aa1!",
        repository,
      }),
    ).rejects.toThrow("account_disabled");
  });

  it("enforces the policy and rejects reuse of the current password", async () => {
    const currentPassword = "Current-Password-Aa1!";
    const repository = createRepository({
      findIdentityById: vi.fn().mockResolvedValue({
        email: "user@example.com",
        emailVerifiedAt: "2026-07-08T00:00:00.000Z",
        id: "user-1",
        passwordHash: await createPasswordHash(currentPassword),
        status: "active",
      }),
    });

    await expect(
      changePasswordForAuthenticatedIdentity({
        currentPassword,
        identityId: "user-1",
        newPassword: "short",
        repository,
      }),
    ).rejects.toThrow("password_too_short");
    await expect(
      changePasswordForAuthenticatedIdentity({
        currentPassword,
        identityId: "user-1",
        newPassword: currentPassword,
        repository,
      }),
    ).rejects.toThrow("new_password_matches_current");
  });

  it("treats a stale conditional update as an invalid current password", async () => {
    const currentPassword = "Current-Password-Aa1!";
    const repository = createRepository({
      changePasswordAndRevokeSessions: vi.fn().mockResolvedValue(false),
      findIdentityById: vi.fn().mockResolvedValue({
        email: "user@example.com",
        emailVerifiedAt: "2026-07-08T00:00:00.000Z",
        id: "user-1",
        passwordHash: await createPasswordHash(currentPassword),
        status: "active",
      }),
    });

    await expect(
      changePasswordForAuthenticatedIdentity({
        currentPassword,
        identityId: "user-1",
        newPassword: "New-Password-Aa1!",
        repository,
      }),
    ).rejects.toThrow("current_password_invalid");
  });
});
