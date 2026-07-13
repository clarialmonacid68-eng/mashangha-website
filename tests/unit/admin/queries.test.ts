import { describe, expect, it } from "vitest";

import { SupabaseAdminRepository } from "@/lib/domain/admin/repositories/supabase";

type QueryResult = {
  data: unknown;
  error: { message: string } | null;
};

class FakeAdminService {
  readonly calls: Array<{ method: string; value: unknown }> = [];
  private table = "";

  constructor(private readonly result: QueryResult) {}

  from(table: string) {
    this.table = table;
    this.calls.push({ method: "from", value: table });
    return this;
  }

  select(columns: string) {
    this.calls.push({ method: "select", value: columns });
    return this;
  }

  order(column: string, options: { ascending: boolean }) {
    this.calls.push({ method: "order", value: { column, options } });
    return this;
  }

  eq(column: string, value: unknown) {
    this.calls.push({ method: "eq", value: { column, value } });
    return this;
  }

  ilike(column: string, value: string) {
    this.calls.push({ method: "ilike", value: { column, value } });
    return this;
  }

  in(column: string, values: unknown[]) {
    this.calls.push({ method: "in", value: { column, values } });
    return this;
  }

  or(expression: string) {
    this.calls.push({ method: "or", value: expression });
    return this;
  }

  maybeSingle() {
    this.calls.push({ method: "maybeSingle", value: true });
    return Promise.resolve(this.currentResult());
  }

  limit(count: number) {
    this.calls.push({ method: "limit", value: count });
    return Promise.resolve(this.currentResult());
  }

  private currentResult() {
    if (this.table === "user_roles" && !this.result.error) {
      return { data: { user_id: "admin-1" }, error: null };
    }
    return this.result;
  }

  then(
    resolve: (result: QueryResult) => unknown,
    reject?: (reason: unknown) => unknown,
  ) {
    return Promise.resolve(this.currentResult()).then(resolve, reject);
  }
}

function repository(service: FakeAdminService) {
  return new SupabaseAdminRepository(service as never);
}

describe("Supabase admin transition repository", () => {
  it("preserves bounded user filters", async () => {
    const service = new FakeAdminService({ data: null, error: null });

    await expect(
      repository(service).listUsers("admin-1", {
        developerStatus: "approved",
        keyword: "Ada",
        role: "developer",
        suspended: true,
        userId: "user-1",
      }),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({ method: "from", value: "profiles" });
    expect(service.calls).toContainEqual({
      method: "ilike",
      value: { column: "display_name", value: "%Ada%" },
    });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "developer_profiles.review_status", value: "approved" },
    });
    expect(service.calls).toContainEqual({ method: "limit", value: 50 });
  });

  it("preserves user-scoped audit filters and limits", async () => {
    const service = new FakeAdminService({ data: null, error: null });

    await expect(
      repository(service).listAuditLogs("admin-1", { userId: "user-1" }),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({
      method: "or",
      value:
        "actor_id.eq.user-1,and(entity_type.eq.profile,entity_id.eq.user-1)",
    });
    expect(service.calls).toContainEqual({ method: "limit", value: 40 });
  });

  it("preserves risk filters without financial writes", async () => {
    const service = new FakeAdminService({ data: null, error: null });
    const repo = repository(service);

    await repo.listSuspendedProfiles("admin-1");
    await repo.listAbnormalPayments("admin-1");

    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "is_suspended", value: true },
    });
    expect(service.calls).toContainEqual({
      method: "in",
      value: { column: "status", values: ["failed", "closed"] },
    });
    expect(service.calls.filter(({ method }) => method === "limit")).toEqual([
      { method: "limit", value: 20 },
      { method: "limit", value: 20 },
    ]);
  });

  it("propagates backend errors from administrator validation", async () => {
    const service = new FakeAdminService({
      data: null,
      error: { message: "database unavailable" },
    });

    await expect(repository(service).listUsers("admin-1")).rejects.toThrow(
      "database unavailable",
    );
  });
});
