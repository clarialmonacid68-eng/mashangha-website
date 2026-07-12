import { beforeEach, describe, expect, it, vi } from "vitest";

import { PostgresDemandRepository } from "@/lib/domain/demands/repositories/postgres";

const input = {
  attachments: [{ contentType: "text/plain", fileName: "spec.txt", sizeBytes: 12, storagePath: "demand/spec.txt" }],
  budgetMaxCents: 200000, budgetMinCents: 100000,
  cooperationMode: "fixed_scope" as const,
  description: "A detailed demand for PostgreSQL repository testing.",
  expectedDeliveryDays: 14, projectType: "website" as const, title: "Build website",
};

function database() {
  const query = vi.fn(async (...[sql]: [string, unknown[]?]) => {
    if (sql.includes("from public.profiles")) return { rows: [{ id: "customer-1" }], rowCount: 1 };
    if (sql.includes("returning *")) return { rows: [{ id: "demand-1", status: "draft" }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  const client = { query, release: vi.fn() };
  return { connect: vi.fn(async () => client), query, client };
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("PostgresDemandRepository", () => {
  it("creates a draft and attachment metadata in one actor-locked transaction", async () => {
    const db = database();
    const repository = new PostgresDemandRepository(db as never);
    await repository.createDraft("customer-1", input);
    const calls = db.client.query.mock.calls;
    expect(calls.map(([sql]) => sql.trim())).toEqual([
      "BEGIN",
      expect.stringContaining("from public.profiles"),
      expect.stringContaining("insert into public.demands"),
      expect.stringContaining("insert into public.demand_attachments"),
      "COMMIT",
    ]);
    expect(calls[2]?.[1]).toContain("customer-1");
    expect(String(calls[3]?.[1]?.[2])).toContain("demand/spec.txt");
  });

  it("builds public filters with placeholders and escaped wildcard data", async () => {
    const db = database();
    const repository = new PostgresDemandRepository(db as never);
    await repository.listPublished({ keyword: "100%_AI", budgetMaxCents: 200000 });
    const [sql, values] = db.query.mock.calls[0]!;
    expect(sql).toContain("ilike");
    expect(sql).toContain("escape '\\\\'");
    expect(sql).not.toContain("100%_AI");
    expect(values).toContain("%100\\%\\_AI%");
    expect(values).toContain(200000);
  });

  it("rolls back when a customer actor is unavailable", async () => {
    const db = database();
    db.query.mockImplementation(async (...[sql]: [string, unknown[]?]) =>
      sql.includes("from public.profiles") ? { rows: [], rowCount: 0 } : { rows: [], rowCount: 0 },
    );
    const repository = new PostgresDemandRepository(db as never);
    await expect(repository.createDraft("missing", input)).rejects.toThrow("demand_actor_unavailable");
    expect(db.client.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });
});
