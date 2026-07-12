import { beforeEach, describe, expect, it, vi } from "vitest";

import { PostgresDeveloperRepository } from "@/lib/domain/developers/repositories/postgres";

const application = {
  bio: "A detailed synthetic biography for PostgreSQL repository testing.",
  city: "Shanghai",
  contact: "synthetic-contact",
  displayName: "Synthetic Developer",
  headline: "Production delivery engineer",
  payoutSubjectName: "Synthetic Studio",
  payoutSubjectType: "individual" as const,
  portfolio: {
    description: "A deterministic application delivery case study.",
    imageUrl: "https://example.invalid/portfolio.png",
    title: "Synthetic portfolio",
    url: "https://example.invalid/portfolio",
  },
  serviceScopes: ["website", "automation"],
  skills: ["TypeScript", "PostgreSQL"],
};

function createDatabase() {
  const query = vi.fn(async (...[sql]: [string, unknown[]?]) => {
    if (sql.includes("from public.profiles")) {
      return { rowCount: 1, rows: [{ id: "developer-1" }] };
    }
    if (sql.includes("returning")) {
      return {
        rowCount: 1,
        rows: [{
          bio: application.bio,
          review_status: "pending",
          skills: application.skills,
          user_id: "developer-1",
        }],
      };
    }
    return { rowCount: 0, rows: [] };
  });
  const client = { query, release: vi.fn() };
  return {
    client,
    connect: vi.fn(async () => client),
    query,
  };
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("PostgresDeveloperRepository", () => {
  it("uses bounded approved-only SQL for public reads", async () => {
    const db = createDatabase();
    const repository = new PostgresDeveloperRepository(db as never);

    await repository.listPublic();
    await repository.getPublicDetail("developer-1");

    const listCall = db.query.mock.calls[0];
    const detailCall = db.query.mock.calls[1];
    expect(listCall?.[0]).toContain("review_status = 'approved'");
    expect(listCall?.[0]).toContain("limit 24");
    expect(listCall?.[0]).not.toContain("contact");
    expect(listCall?.[0]).not.toContain("payout_subject");
    expect(detailCall?.[0]).toContain("user_id = $1");
    expect(detailCall?.[1]).toEqual(["developer-1"]);
  });

  it("applies idempotently inside one locked transaction", async () => {
    const db = createDatabase();
    const repository = new PostgresDeveloperRepository(db as never);

    await repository.applyForRole("developer-1");

    expect(db.client.query.mock.calls.map(([sql]) => sql.trim())).toEqual([
      "BEGIN",
      expect.stringContaining("for update"),
      expect.stringContaining("insert into public.developer_profiles"),
      expect.stringContaining("insert into public.user_roles"),
      "COMMIT",
    ]);
    expect(db.client.query.mock.calls[1]?.[1]).toEqual(["developer-1"]);
    expect(db.client.query.mock.calls[2]?.[0]).toContain("on conflict");
    expect(db.client.query.mock.calls[3]?.[0]).toContain("on conflict");
    expect(db.client.release).toHaveBeenCalledOnce();
  });

  it("rejects an unavailable actor and rolls back before writes", async () => {
    const db = createDatabase();
    db.query.mockImplementation(async () => ({ rowCount: 0, rows: [] }));
    const repository = new PostgresDeveloperRepository(db as never);

    await expect(repository.applyForRole("missing-user")).rejects.toThrow(
      "developer_actor_unavailable",
    );
    expect(db.client.query.mock.calls.map(([sql]) => sql.trim())).toEqual([
      "BEGIN",
      expect.stringContaining("for update"),
      "ROLLBACK",
    ]);
  });

  it("submits parameterized profile data and clears review-only values", async () => {
    const db = createDatabase();
    const repository = new PostgresDeveloperRepository(db as never);

    await expect(
      repository.submitApplication("developer-1", application),
    ).resolves.toMatchObject({ review_status: "pending" });

    const calls = db.client.query.mock.calls;
    const upsert = calls.find(([sql]) => sql.includes("returning"));
    expect(upsert?.[0]).toContain("review_status = 'pending'");
    expect(upsert?.[0]).toContain("rejection_reason = null");
    expect(upsert?.[0]).toContain("starting_price_cents = null");
    expect(upsert?.[0]).toContain("hourly_rate_cents = null");
    expect(upsert?.[0]).not.toContain(application.contact);
    expect(upsert?.[0]).not.toContain(application.displayName);
    expect(upsert?.[1]).toEqual([
      "developer-1",
      application.displayName,
      application.headline,
      application.city,
      application.bio,
      application.skills,
      application.serviceScopes,
      application.portfolio.title,
      application.portfolio.description,
      application.portfolio.url,
      application.portfolio.imageUrl,
      application.contact,
      application.payoutSubjectType,
      application.payoutSubjectName,
    ]);
    expect(calls.at(-1)?.[0]).toBe("COMMIT");
  });

  it("rolls back and maps unexpected database failures", async () => {
    const db = createDatabase();
    db.query.mockImplementation(async (sql: string) => {
      if (sql.includes("from public.profiles")) {
        return { rowCount: 1, rows: [{ id: "developer-1" }] };
      }
      if (sql.includes("insert into public.developer_profiles")) {
        throw Object.assign(new Error("write failed"), { code: "XX000" });
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = new PostgresDeveloperRepository(db as never);

    await expect(repository.applyForRole("developer-1")).rejects.toThrow(
      "developer_repository_failed",
    );
    expect(db.client.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });
});
