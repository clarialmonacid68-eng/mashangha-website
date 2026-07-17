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

const config = {
  connectionString: "postgres://user:secret@clone.internal/mshcode_clone",
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 30_000,
  max: 10,
  ssl: false,
  statement_timeout: 10_000,
  statementTimeout: 10_000,
};

beforeEach(() => {
  delete globalPools.__mshPostgresPool;
  vi.stubEnv("DATABASE_URL", config.connectionString);
  vi.stubEnv("DATABASE_SSL_MODE", "disable");
  vi.stubEnv("NODE_ENV", "test");
  pgMock.Pool.mockClear();
  pgMock.pool.on.mockClear();
  pgMock.pool.query.mockClear();
});

afterEach(() => {
  delete globalPools.__mshPostgresPool;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("PostgreSQL pool", () => {
  it("handles idle client errors without throwing or logging secrets", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { createPostgresPool } = await import("@/lib/db/postgres/pool");

    createPostgresPool(config);

    expect(pgMock.pool.on).toHaveBeenCalledWith("error", expect.any(Function));
    const handler = pgMock.pool.on.mock.calls.find(
      ([event]) => event === "error",
    )?.[1] as ((error: unknown) => void) | undefined;
    const idleError = Object.assign(
      new Error(
        "connection lost: postgres://user:secret@clone.internal/mshcode_clone",
      ),
      { code: "57P01" },
    );

    expect(handler).toBeTypeOf("function");
    expect(() => handler?.(idleError)).not.toThrow();
    expect(log).toHaveBeenCalledWith("postgres_pool_idle_error", {
      code: "57P01",
    });

    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toContain(idleError.message);
    expect(logged).not.toContain("secret");
    expect(logged).not.toContain(config.connectionString);
  });

  it("keeps the global pool cache", async () => {
    const { getPostgresPool } = await import("@/lib/db/postgres/pool");

    expect(getPostgresPool()).toBe(pgMock.pool);
    expect(getPostgresPool()).toBe(pgMock.pool);
    expect(pgMock.Pool).toHaveBeenCalledOnce();
    expect(globalPools.__mshPostgresPool).toBe(pgMock.pool);
  });
});
