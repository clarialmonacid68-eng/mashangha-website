import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/server", () => ({
  createServiceClient: vi.fn(() => ({ backend: "supabase" })),
}));

const globalPools = globalThis as typeof globalThis & {
  __mshPostgresPool?: unknown;
};

const factories = [
  [
    "demand",
    "@/lib/domain/demands/repository",
    "getDemandRepository",
    "PostgresDemandRepository",
  ],
  [
    "quote",
    "@/lib/domain/quotes/repository",
    "getQuoteRepository",
    "PostgresQuoteRepository",
  ],
  [
    "product",
    "@/lib/domain/products/repository",
    "getProductRepository",
    "PostgresProductRepository",
  ],
  [
    "order",
    "@/lib/domain/orders/repository",
    "getOrderRepository",
    "PostgresOrderRepository",
  ],
  [
    "dispute",
    "@/lib/domain/disputes/repository",
    "getDisputeRepository",
    "PostgresDisputeRepository",
  ],
  [
    "finance",
    "@/lib/domain/finance/repository",
    "getFinancialRepository",
    "PostgresFinancialRepository",
  ],
] as const;

afterEach(() => {
  delete globalPools.__mshPostgresPool;
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("production PostgreSQL business repository factories", () => {
  it.each(factories)(
    "selects the PostgreSQL %s repository with TLS enabled",
    async (_, modulePath, factoryName, expectedConstructor) => {
      vi.stubEnv("DATA_BACKEND", "postgres");
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("DATABASE_URL", "postgres://localhost/mshcode_test");
      vi.stubEnv("DATABASE_SSL_MODE", "require");

      const repositoryModule = (await import(modulePath)) as Record<
        string,
        unknown
      >;
      const factory = repositoryModule[factoryName];

      expect(factory).toBeTypeOf("function");
      expect((factory as () => object)().constructor.name).toBe(
        expectedConstructor,
      );
    },
  );
});
