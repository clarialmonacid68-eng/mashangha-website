import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  PostgresDomesticAuthRepository,
  type PostgresQueryExecutor,
} from "@/lib/auth/repositories/postgres";

const query = vi.fn();
const repository = new PostgresDomesticAuthRepository({
  query: query as PostgresQueryExecutor["query"],
});

describe("PostgresDomesticAuthRepository", () => {
  beforeEach(() => query.mockReset());

  it("uses the atomic registration function", async () => {
    query.mockResolvedValue({ rows: [{ identity_id: "user-1" }] });

    await repository.createIdentityWithCustomerRole({
      email: "user@example.com",
      id: "user-1",
      passwordHash: "pbkdf2_sha256$210000$salt$hash",
      status: "pending_verification",
      verificationToken: {
        expiresAt: "2026-07-11T00:00:00.000Z",
        tokenHash: "verify-hash",
      },
    });

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining(
        "create_domestic_identity_with_customer_role",
      ),
      [
        "user-1",
        "user@example.com",
        "pbkdf2_sha256$210000$salt$hash",
        "pending_verification",
        "verify-hash",
        "2026-07-11T00:00:00.000Z",
      ],
    );
  });

  it("maps identity rows", async () => {
    query.mockResolvedValue({
      rows: [
        {
          email: "user@example.com",
          email_verified_at: null,
          id: "user-1",
          password_hash: "hash",
          status: "pending_verification",
        },
      ],
    });

    await expect(
      repository.findIdentityByEmail("user@example.com"),
    ).resolves.toEqual({
      email: "user@example.com",
      emailVerifiedAt: null,
      id: "user-1",
      passwordHash: "hash",
      status: "pending_verification",
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("where email = $1"),
      ["user@example.com"],
    );
  });

  it("looks up identities by bound ID", async () => {
    query.mockResolvedValue({
      rows: [
        {
          email: "user@example.com",
          email_verified_at: "2026-07-10T12:34:56.789Z",
          id: "user-1",
          password_hash: "hash",
          status: "active",
        },
      ],
    });

    await expect(repository.findIdentityById("user-1")).resolves.toEqual({
      email: "user@example.com",
      emailVerifiedAt: "2026-07-10T12:34:56.789Z",
      id: "user-1",
      passwordHash: "hash",
      status: "active",
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("where id = $1"),
      ["user-1"],
    );
  });

  it("normalizes a native verification Date to an ISO string", async () => {
    query.mockResolvedValue({
      rows: [
        {
          email: "verified@example.com",
          email_verified_at: new Date("2026-07-10T12:34:56.789Z"),
          id: "user-verified",
          password_hash: "hash",
          status: "active",
        },
      ],
    });

    await expect(
      repository.findIdentityByEmail("verified@example.com"),
    ).resolves.toMatchObject({
      emailVerifiedAt: "2026-07-10T12:34:56.789Z",
    });
  });

  it("preserves a verification timestamp string", async () => {
    query.mockResolvedValue({
      rows: [
        {
          email: "verified@example.com",
          email_verified_at: "2026-07-10T12:34:56.789Z",
          id: "user-verified",
          password_hash: "hash",
          status: "active",
        },
      ],
    });

    await expect(
      repository.findIdentityByEmail("verified@example.com"),
    ).resolves.toMatchObject({
      emailVerifiedAt: "2026-07-10T12:34:56.789Z",
    });
  });

  it("maps a current user with filtered roles", async () => {
    query.mockResolvedValue({
      rows: [
        {
          developer_review_status: "approved",
          email: "user@example.com",
          id: "user-1",
          is_suspended: false,
          roles: ["customer", "developer", "unknown"],
          status: "active",
        },
      ],
    });

    await expect(
      repository.findCurrentUserBySessionHash("session-hash"),
    ).resolves.toEqual({
      developerReviewStatus: "approved",
      email: "user@example.com",
      id: "user-1",
      isSuspended: false,
      roles: ["customer", "developer"],
      status: "active",
    });
  });

  it("leaves identity and suspension rejection to the session layer", async () => {
    query.mockResolvedValue({
      rows: [
        {
          developer_review_status: "unexpected",
          email: "user@example.com",
          id: "user-1",
          is_suspended: true,
          roles: ["admin"],
          status: "disabled",
        },
      ],
    });

    await expect(
      repository.findCurrentUserBySessionHash("session-hash"),
    ).resolves.toEqual({
      developerReviewStatus: null,
      email: "user@example.com",
      id: "user-1",
      isSuspended: true,
      roles: ["admin"],
      status: "disabled",
    });

    const sql = query.mock.calls[0]?.[0] as string;
    expect(sql).toContain("s.revoked_at is null");
    expect(sql).toContain("s.expires_at > now()");
    expect(sql).not.toMatch(/ai\.status\s*(?:=|in\s*\()/i);
    expect(sql).not.toMatch(/p\.is_suspended\s*=/i);
    expect(query).toHaveBeenCalledWith(expect.any(String), ["session-hash"]);
  });

  it("returns null for missing tokens and identities", async () => {
    query.mockResolvedValue({ rows: [] });

    await expect(
      repository.verifyEmailWithToken({ tokenHash: "missing" }),
    ).resolves.toBeNull();
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining("public.verify_domestic_email_token($1)"),
      ["missing"],
    );
    await expect(
      repository.resetPasswordWithToken({
        passwordHash: "new-hash",
        tokenHash: "missing",
      }),
    ).resolves.toBeNull();
    await expect(
      repository.findIdentityByEmail("missing@example.com"),
    ).resolves.toBeNull();
  });

  it("creates sessions atomically with the expected password hash", async () => {
    query.mockResolvedValue({ rows: [{ created: true }] });

    await expect(
      repository.createSession({
        expectedPasswordHash: "pbkdf2_sha256$210000$salt$hash",
        expiresAt: "2026-08-10T00:00:00.000Z",
        identityId: "user-1",
        sessionHash: "session-hash",
      }),
    ).resolves.toBe(true);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("create_domestic_session"),
      [
        "user-1",
        "session-hash",
        "2026-08-10T00:00:00.000Z",
        "pbkdf2_sha256$210000$salt$hash",
      ],
    );
  });

  it("maps a rejected atomic session creation to false", async () => {
    query.mockResolvedValue({ rows: [{ created: false }] });

    await expect(
      repository.createSession({
        expectedPasswordHash: "stale-hash",
        expiresAt: "2026-08-10T00:00:00.000Z",
        identityId: "user-1",
        sessionHash: "session-hash",
      }),
    ).resolves.toBe(false);
  });

  it("replaces tokens with bound parameters", async () => {
    query.mockResolvedValue({ rows: [] });

    await repository.replaceEmailToken({
      expiresAt: "2026-07-11T00:00:00.000Z",
      identityId: "user-1",
      purpose: "password_reset",
      tokenHash: "reset-hash",
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("replace_auth_email_token"),
      [
        "user-1",
        "password_reset",
        "reset-hash",
        "2026-07-11T00:00:00.000Z",
      ],
    );
  });

  it("resets passwords atomically with bound parameters", async () => {
    query.mockResolvedValue({ rows: [{ identity_id: "user-1" }] });

    await expect(
      repository.resetPasswordWithToken({
        passwordHash: "pbkdf2_sha256$210000$salt$newhash",
        tokenHash: "reset-hash",
      }),
    ).resolves.toEqual({ identityId: "user-1" });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("reset_domestic_password"),
      ["reset-hash", "pbkdf2_sha256$210000$salt$newhash"],
    );
  });

  it("changes passwords and revokes sessions through the atomic RPC", async () => {
    query.mockResolvedValue({ rows: [{ changed: true }] });

    await expect(
      repository.changePasswordAndRevokeSessions({
        expectedPasswordHash: "old-hash",
        identityId: "user-1",
        passwordHash: "new-hash",
      }),
    ).resolves.toBe(true);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("public.change_domestic_password($1, $2, $3)"),
      ["user-1", "old-hash", "new-hash"],
    );
  });

  it("returns false when the expected password hash is stale", async () => {
    query.mockResolvedValue({ rows: [{ changed: false }] });

    await expect(
      repository.changePasswordAndRevokeSessions({
        expectedPasswordHash: "stale-hash",
        identityId: "user-1",
        passwordHash: "new-hash",
      }),
    ).resolves.toBe(false);
  });

  it("revokes one session with a bound hash", async () => {
    query.mockResolvedValue({ rows: [] });

    await repository.revokeSession("session-hash");
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("revoke_auth_session"),
      ["session-hash"],
    );
  });
});
