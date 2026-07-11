import { describe, expect, it, vi } from "vitest";

import {
  mapPostgresAuthError,
  runPostgresOperation,
} from "@/lib/db/postgres/errors";

describe("PostgreSQL error mapping", () => {
  it("maps the email unique constraint", () => {
    expect(
      mapPostgresAuthError("register", {
        code: "23505",
        constraint: "auth_identities_email_key",
      }).message,
    ).toBe("email_already_registered");
  });

  it("maps duplicate Session hashes", () => {
    expect(
      mapPostgresAuthError("session_create", {
        code: "23505",
        constraint: "auth_sessions_session_hash_key",
      }).message,
    ).toBe("session_create_failed");
  });

  it("maps connection errors without exposing their message", () => {
    const error = mapPostgresAuthError("login", {
      code: "ECONNREFUSED",
      message: "postgres://user:password@host/database",
    });
    expect(error.message).toBe("auth_database_unavailable");
    expect(error.message).not.toContain("password");
  });

  it.each([
    "ENOTFOUND",
    "ECONNRESET",
    "57P03",
    "53300",
    "08000",
    "08001",
    "08003",
    "08004",
    "08006",
    "08007",
    "08P01",
  ])("maps database availability error %s", (code) => {
    expect(
      mapPostgresAuthError("login", {
        code,
        message: "postgres://user:secret@host/database",
      }).message,
    ).toBe("auth_database_unavailable");
  });

  it.each([
    "timeout exceeded when trying to connect",
    "Connection terminated due to connection timeout",
  ])("maps pg-pool timeout without an error code: %s", (message) => {
    expect(mapPostgresAuthError("login", { message }).message).toBe(
      "auth_database_unavailable",
    );
  });

  it("maps a code-less pg-pool timeout when its cause has a connection code", () => {
    expect(
      mapPostgresAuthError(
        "login",
        new Error("Connection terminated due to connection timeout", {
          cause: { code: "ETIMEDOUT" },
        }),
      ).message,
    ).toBe("auth_database_unavailable");
  });

  it("maps generic failures to a stable public code", () => {
    expect(
      mapPostgresAuthError("identity_lookup", {
        code: "XX000",
        message: "internal database detail",
      }).message,
    ).toBe("auth_repository_failed");
  });

  it("logs sanitized operation metadata", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(
      runPostgresOperation("session_lookup", async () => {
        throw { code: "57P01", constraint: undefined, message: "secret" };
      }),
    ).rejects.toThrow("auth_database_unavailable");
    expect(log).toHaveBeenCalledWith("postgres_operation_failed", {
      code: "57P01",
      constraint: null,
      durationMs: expect.any(Number),
      operation: "session_lookup",
    });
    log.mockRestore();
  });

  it("records successful operation duration without query values", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await expect(
      runPostgresOperation("identity_lookup", async () => "ok"),
    ).resolves.toBe("ok");
    expect(log).toHaveBeenCalledWith("postgres_operation_completed", {
      durationMs: expect.any(Number),
      operation: "identity_lookup",
    });
    log.mockRestore();
  });
});
