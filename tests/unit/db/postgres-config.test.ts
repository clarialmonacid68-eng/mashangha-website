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
