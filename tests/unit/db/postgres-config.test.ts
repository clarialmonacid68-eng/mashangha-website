import { describe, expect, it } from "vitest";

import { readPostgresConfig } from "@/lib/db/postgres/config";

const baseEnv = {
  DATABASE_CA_CERT: "-----BEGIN CERTIFICATE-----\\nca\\n-----END CERTIFICATE-----",
  DATABASE_CONNECT_TIMEOUT_MS: "5000",
  DATABASE_IDLE_TIMEOUT_MS: "30000",
  DATABASE_POOL_MAX: "10",
  DATABASE_SSL_MODE: "verify-full",
  DATABASE_STATEMENT_TIMEOUT_MS: "10000",
  DATABASE_URL: "postgres://user:secret@clone.internal:5432/mshcode_clone",
  NODE_ENV: "test",
};

describe("PostgreSQL config", () => {
  it("parses verified TLS and pool limits", () => {
    expect(readPostgresConfig(baseEnv)).toMatchObject({
      connectionString: baseEnv.DATABASE_URL,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      max: 10,
      ssl: {
        ca: "-----BEGIN CERTIFICATE-----\nca\n-----END CERTIFICATE-----",
        rejectUnauthorized: true,
      },
      statementTimeout: 10000,
    });
  });

  it("allows disabled TLS only outside production", () => {
    expect(
      readPostgresConfig({
        ...baseEnv,
        DATABASE_CA_CERT: "",
        DATABASE_SSL_MODE: "disable",
      }).ssl,
    ).toBe(false);
  });

  it("supports require TLS without CA verification", () => {
    expect(
      readPostgresConfig({
        ...baseEnv,
        DATABASE_CA_CERT: "",
        DATABASE_SSL_MODE: "require",
      }).ssl,
    ).toEqual({ rejectUnauthorized: false });
  });

  it("rejects disabled TLS in production", () => {
    expect(() =>
      readPostgresConfig({
        ...baseEnv,
        DATABASE_CA_CERT: "",
        DATABASE_SSL_MODE: "disable",
        NODE_ENV: "production",
      }),
    ).toThrow("database_ssl_required_in_production");
  });

  it("rejects unsupported TLS modes", () => {
    expect(() =>
      readPostgresConfig({
        ...baseEnv,
        DATABASE_SSL_MODE: "no-verify",
      }),
    ).toThrow("database_ssl_mode_invalid");
  });

  it.each([
    "?sslmode=disable",
    "?sslmode=no-verify",
    "?statement_timeout=1",
    "?application_name=auth-test",
    "?host=override.internal",
    "#sslmode=disable",
  ])("rejects DATABASE_URL option override %s", (suffix) => {
    expect(() =>
      readPostgresConfig({
        ...baseEnv,
        DATABASE_URL: `${baseEnv.DATABASE_URL}${suffix}`,
      }),
    ).toThrow("database_url_options_not_allowed");
  });

  it.each([
    "mysql://user:secret@clone.internal:3306/mshcode_clone",
    "https://clone.internal/mshcode_clone",
    "not a database URL",
    "postgres://clone.internal:not-a-port/mshcode_clone",
  ])("rejects an invalid DATABASE_URL: %s", (databaseUrl) => {
    expect(() =>
      readPostgresConfig({ ...baseEnv, DATABASE_URL: databaseUrl }),
    ).toThrow("database_url_invalid");
  });

  it("keeps a normal postgresql URL unchanged", () => {
    const databaseUrl =
      "postgresql://user:secret@clone.internal:5432/mshcode_clone";

    expect(
      readPostgresConfig({ ...baseEnv, DATABASE_URL: databaseUrl })
        .connectionString,
    ).toBe(databaseUrl);
  });

  it("rejects missing URLs, CA data, and non-positive limits", () => {
    expect(() => readPostgresConfig({ ...baseEnv, DATABASE_URL: "" })).toThrow(
      "database_url_required",
    );
    expect(() =>
      readPostgresConfig({ ...baseEnv, DATABASE_CA_CERT: "" }),
    ).toThrow("database_ca_cert_required");
    expect(() =>
      readPostgresConfig({ ...baseEnv, DATABASE_POOL_MAX: "0" }),
    ).toThrow("database_pool_max_invalid");
  });
});
