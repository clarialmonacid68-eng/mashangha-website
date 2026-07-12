import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/server", () => ({
  createServiceClient: vi.fn(() => ({ backend: "supabase" })),
}));

async function loadRepository() {
  const { getDeveloperRepository } = await import(
    "@/lib/domain/developers/repository"
  );
  return getDeveloperRepository();
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("developer repository factory", () => {
  it("selects and reuses the Supabase transition repository", async () => {
    vi.stubEnv("DATA_BACKEND", "supabase");

    const first = await loadRepository();
    const second = await loadRepository();

    expect(first.constructor.name).toBe("SupabaseDeveloperRepository");
    expect(second).toBe(first);
  });

  it("fails closed for missing or invalid backends", async () => {
    vi.stubEnv("DATA_BACKEND", "");
    await expect(loadRepository()).rejects.toThrow("data_backend_required");

    vi.resetModules();
    vi.stubEnv("DATA_BACKEND", "invalid");
    await expect(loadRepository()).rejects.toThrow("data_backend_invalid");
  });

  it("selects PostgreSQL only outside production", async () => {
    vi.stubEnv("DATA_BACKEND", "postgres");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DATABASE_URL", "postgres://localhost/mshcode_test");
    vi.stubEnv("DATABASE_SSL_MODE", "disable");
    expect((await loadRepository()).constructor.name).toBe(
      "PostgresDeveloperRepository",
    );

    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    await expect(loadRepository()).rejects.toThrow(
      "postgres_business_not_ready_for_production",
    );
  });
});
