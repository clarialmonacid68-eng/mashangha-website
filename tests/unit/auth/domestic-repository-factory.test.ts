import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pgMock = vi.hoisted(() => {
  const pool = {
    on: vi.fn(),
    query: vi.fn(),
  };

  return {
    Pool: vi.fn(function Pool() {
      return pool;
    }),
    pool,
  };
});

vi.mock("pg", () => ({ Pool: pgMock.Pool }));

const globalPools = globalThis as typeof globalThis & {
  __mshPostgresPool?: unknown;
};

beforeEach(() => {
  delete globalPools.__mshPostgresPool;
  pgMock.Pool.mockClear();
  pgMock.pool.on.mockClear();
  pgMock.pool.query.mockClear();
});

afterEach(() => {
  delete globalPools.__mshPostgresPool;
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
    const repository = getDomesticAuthRepository();

    expect(repository.constructor.name).toBe(
      "PostgresDomesticAuthRepository",
    );
    expect(pgMock.Pool).toHaveBeenCalledOnce();
    expect(globalPools.__mshPostgresPool).toBe(pgMock.pool);
    expect(getDomesticAuthRepository()).toBe(repository);
    expect(pgMock.Pool).toHaveBeenCalledOnce();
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

  it("selects PostgreSQL in production with TLS enabled", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv(
      "DATABASE_URL",
      "postgres://user:secret@127.0.0.1:5432/mshcode_test",
    );
    vi.stubEnv("DATABASE_SSL_MODE", "require");
    const { getDomesticAuthRepository } = await import("@/lib/auth/repository");

    const repository = getDomesticAuthRepository();

    expect(repository.constructor.name).toBe(
      "PostgresDomesticAuthRepository",
    );
    expect(pgMock.Pool).toHaveBeenCalledOnce();
    expect(globalPools.__mshPostgresPool).toBe(pgMock.pool);
  });
});
