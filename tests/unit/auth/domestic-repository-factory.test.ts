import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});

describe("domestic Auth repository factory", () => {
  it("selects the Supabase transition backend explicitly", async () => {
    vi.stubEnv("DATA_BACKEND", "supabase");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
    expect(getDomesticAuthRepository().constructor.name).toBe(
      "SupabaseTransitionDomesticAuthRepository",
    );
  });

  it("selects PostgreSQL in non-production", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv(
      "DATABASE_URL",
      "postgres://user:secret@127.0.0.1:5432/mshcode_test",
    );
    vi.stubEnv("DATABASE_SSL_MODE", "disable");
    vi.stubEnv("NODE_ENV", "test");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
    expect(getDomesticAuthRepository().constructor.name).toBe(
      "PostgresDomesticAuthRepository",
    );
  });

  it("fails closed for missing and unknown backends", async () => {
    vi.stubEnv("DATA_BACKEND", "invalid");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
    expect(() => getDomesticAuthRepository()).toThrow("data_backend_invalid");
  });

  it("fails closed when DATA_BACKEND is missing", async () => {
    vi.stubEnv("DATA_BACKEND", "");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
    expect(() => getDomesticAuthRepository()).toThrow("data_backend_required");
  });

  it("blocks a partial PostgreSQL cutover in production", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("NODE_ENV", "production");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");
    expect(() => getDomesticAuthRepository()).toThrow(
      "postgres_auth_not_ready_for_production",
    );
  });
});
