import { describe, expect, it, vi } from "vitest";

import { hashToken } from "@/lib/auth/domestic";
import {
  getCurrentDomesticUser,
  requireDomesticUser,
} from "@/lib/auth/session";
import type { DomesticAuthRepository } from "@/lib/auth/repository";

function createRepository(
  user: Awaited<ReturnType<DomesticAuthRepository["findCurrentUserBySessionHash"]>>,
): DomesticAuthRepository {
  return {
    changePasswordAndRevokeSessions: vi.fn(),
    createIdentityWithCustomerRole: vi.fn(),
    createSession: vi.fn().mockResolvedValue(true),
    findCurrentUserBySessionHash: vi.fn().mockResolvedValue(user),
    findIdentityById: vi.fn(),
    findIdentityByEmail: vi.fn(),
    replaceEmailToken: vi.fn(),
    revokeSession: vi.fn(),
    resetPasswordWithToken: vi.fn(),
    verifyEmailWithToken: vi.fn(),
  };
}

describe("domestic session helpers", () => {
  it("returns null when the msh_session cookie is missing", async () => {
    const repository = createRepository(null);

    await expect(
      getCurrentDomesticUser({ repository, sessionToken: null }),
    ).resolves.toBeNull();

    expect(repository.findCurrentUserBySessionHash).not.toHaveBeenCalled();
  });

  it("returns null when the session hash is invalid", async () => {
    const repository = createRepository(null);

    await expect(
      getCurrentDomesticUser({ repository, sessionToken: "msh_sess_missing" }),
    ).resolves.toBeNull();

    expect(repository.findCurrentUserBySessionHash).toHaveBeenCalledWith(
      hashToken("msh_sess_missing"),
    );
  });

  it("returns the current user for a valid session", async () => {
    const repository = createRepository({
      developerReviewStatus: "approved",
      email: "user@example.com",
      id: "user-1",
      isSuspended: false,
      roles: ["customer", "developer"],
      status: "active",
    });

    await expect(
      getCurrentDomesticUser({ repository, sessionToken: "msh_sess_valid" }),
    ).resolves.toEqual({
      developerReviewStatus: "approved",
      email: "user@example.com",
      id: "user-1",
      isSuspended: false,
      roles: ["customer", "developer"],
      status: "active",
    });
  });

  it("treats disabled or suspended users as unauthenticated", async () => {
    const disabledRepository = createRepository({
      developerReviewStatus: null,
      email: "disabled@example.com",
      id: "disabled-user",
      isSuspended: false,
      roles: ["customer"],
      status: "disabled",
    });
    const suspendedRepository = createRepository({
      developerReviewStatus: null,
      email: "suspended@example.com",
      id: "suspended-user",
      isSuspended: true,
      roles: ["customer"],
      status: "active",
    });

    await expect(
      getCurrentDomesticUser({
        repository: disabledRepository,
        sessionToken: "msh_sess_disabled",
      }),
    ).resolves.toBeNull();
    await expect(
      getCurrentDomesticUser({
        repository: suspendedRepository,
        sessionToken: "msh_sess_suspended",
      }),
    ).resolves.toBeNull();
  });

  it("throws when a domestic user is required but missing", async () => {
    const repository = createRepository(null);

    await expect(
      requireDomesticUser({ repository, sessionToken: "msh_sess_missing" }),
    ).rejects.toThrow("domestic_auth_required");
  });
});
