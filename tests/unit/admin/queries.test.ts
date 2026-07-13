import { describe, expect, it } from "vitest";

import {
  listAdminDemands,
  listAdminDevelopers,
  listAdminDisputes,
  listAdminOrders,
  listAdminProducts,
  listDeveloperReviewAuditLogs,
} from "@/lib/domain/admin/queries";
import { SupabaseAdminRepository } from "@/lib/domain/admin/repositories/supabase";

type QueryResult = {
  data: unknown;
  error: { message: string } | null;
};

class FakeAdminListService {
  readonly calls: Array<{ method: string; value: unknown }> = [];
  private table = "";

  constructor(private readonly result: QueryResult) {}

  from(table: string) {
    this.table = table;
    this.calls.push({ method: "from", value: table });
    return this;
  }

  private currentResult() {
    if (this.table === "user_roles" && !this.result.error) {
      return { data: { user_id: "admin-1" }, error: null };
    }
    return this.result;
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

  maybeSingle() {
    this.calls.push({ method: "maybeSingle", value: true });
    return Promise.resolve(this.currentResult());
  }

  or(expression: string) {
    this.calls.push({ method: "or", value: expression });
    return this;
  }

  limit(count: number) {
    this.calls.push({ method: "limit", value: count });
    return Promise.resolve(this.currentResult());
  }

  then(
    resolve: (result: QueryResult) => unknown,
    reject?: (reason: unknown) => unknown,
  ) {
    return Promise.resolve(this.currentResult()).then(resolve, reject);
  }
}

function createRepository(service: FakeAdminListService) {
  return new SupabaseAdminRepository(service as never);
}

describe("admin list queries", () => {
  it("returns an empty array when the backend returns no rows", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(listAdminDemands(service as never)).resolves.toEqual([]);

    expect(service.calls).toContainEqual({ method: "from", value: "demands" });
    expect(service.calls).toContainEqual({
      method: "order",
      value: { column: "created_at", options: { ascending: false } },
    });
    expect(service.calls).toContainEqual({ method: "limit", value: 50 });
  });

  it("lists audit logs with the audit page ordering and limit", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(
      createRepository(service).listAuditLogs("admin-1"),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({
      method: "from",
      value: "audit_logs",
    });
    expect(service.calls).toContainEqual({
      method: "order",
      value: { column: "created_at", options: { ascending: false } },
    });
    expect(service.calls).toContainEqual({ method: "limit", value: 100 });
  });

  it("lists only suspended profiles for risk review", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(
      createRepository(service).listSuspendedProfiles("admin-1"),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({ method: "from", value: "profiles" });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "is_suspended", value: true },
    });
    expect(service.calls).toContainEqual({ method: "limit", value: 20 });
  });

  it("lists failed and closed payments for risk review", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(
      createRepository(service).listAbnormalPayments("admin-1"),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({ method: "from", value: "payments" });
    expect(service.calls).toContainEqual({
      method: "in",
      value: { column: "status", values: ["failed", "closed"] },
    });
    expect(service.calls).toContainEqual({ method: "limit", value: 20 });
  });

  it("lists developer review profiles by most recent update", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(listAdminDevelopers(service as never)).resolves.toEqual([]);

    expect(service.calls).toContainEqual({
      method: "from",
      value: "developer_profiles",
    });
    expect(service.calls).toContainEqual({
      method: "order",
      value: { column: "updated_at", options: { ascending: false } },
    });
    expect(service.calls).toContainEqual({ method: "limit", value: 50 });
  });

  it("lists developer review audit logs for note context", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(
      listDeveloperReviewAuditLogs(service as never),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({
      method: "from",
      value: "audit_logs",
    });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "entity_type", value: "developer_profile" },
    });
    expect(service.calls).toContainEqual({
      method: "order",
      value: { column: "created_at", options: { ascending: false } },
    });
    expect(service.calls).toContainEqual({ method: "limit", value: 100 });
  });

  it("lists admin users with user-focused filters", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(
      createRepository(service).listUsers("admin-1", {
        developerStatus: "approved",
        keyword: "Ada",
        role: "developer",
        suspended: true,
        userId: "user-1",
      }),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({ method: "from", value: "profiles" });
    expect(service.calls).toContainEqual({
      method: "select",
      value:
        "id, display_name, is_suspended, created_at, updated_at, user_roles(role), developer_profiles(review_status, headline, rejection_reason, skills, reviewed_at)",
    });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "id", value: "user-1" },
    });
    expect(service.calls).toContainEqual({
      method: "ilike",
      value: { column: "display_name", value: "%Ada%" },
    });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "is_suspended", value: true },
    });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "user_roles.role", value: "developer" },
    });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: {
        column: "developer_profiles.review_status",
        value: "approved",
      },
    });
    expect(service.calls).toContainEqual({
      method: "order",
      value: { column: "updated_at", options: { ascending: false } },
    });
    expect(service.calls).toContainEqual({ method: "limit", value: 50 });
  });

  it("reads one admin user detail by profile id", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(
      createRepository(service).getUserDetail("admin-1", "user-1"),
    ).resolves.toEqual(null);

    expect(service.calls).toContainEqual({ method: "from", value: "profiles" });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "id", value: "user-1" },
    });
    expect(service.calls).toContainEqual({
      method: "maybeSingle",
      value: true,
    });
  });

  it("lists all demands owned by one user", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(
      createRepository(service).listUserDemands("admin-1", "user-1"),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({ method: "from", value: "demands" });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "customer_id", value: "user-1" },
    });
    expect(service.calls).toContainEqual({
      method: "order",
      value: { column: "created_at", options: { ascending: false } },
    });
  });

  it("lists all orders where the user is customer or developer", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(
      createRepository(service).listUserOrders("admin-1", "user-1"),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({ method: "from", value: "orders" });
    expect(service.calls).toContainEqual({
      method: "or",
      value: "customer_id.eq.user-1,developer_id.eq.user-1",
    });
    expect(service.calls).toContainEqual({
      method: "order",
      value: { column: "created_at", options: { ascending: false } },
    });
  });

  it("lists audit logs where the user is actor or governed profile", async () => {
    const service = new FakeAdminListService({ data: null, error: null });

    await expect(
      createRepository(service).listAuditLogs("admin-1", { userId: "user-1" }),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({
      method: "from",
      value: "audit_logs",
    });
    expect(service.calls).toContainEqual({
      method: "or",
      value: "actor_id.eq.user-1,and(entity_type.eq.profile,entity_id.eq.user-1)",
    });
    expect(service.calls).toContainEqual({
      method: "order",
      value: { column: "created_at", options: { ascending: false } },
    });
    expect(service.calls).toContainEqual({ method: "limit", value: 40 });
  });

  it.each([
    ["products", listAdminProducts],
    ["orders", listAdminOrders],
    ["disputes", listAdminDisputes],
    ["developers", listAdminDevelopers],
    ["developer review audit logs", listDeveloperReviewAuditLogs],
  ])("throws backend errors for %s", async (_table, listFn) => {
    const service = new FakeAdminListService({
      data: null,
      error: { message: "database unavailable" },
    });

    await expect(listFn(service as never)).rejects.toThrow(
      "database unavailable",
    );
  });

  it.each([
    ["audit logs", (repository: SupabaseAdminRepository) => repository.listAuditLogs("admin-1")],
    ["suspended profiles", (repository: SupabaseAdminRepository) => repository.listSuspendedProfiles("admin-1")],
    ["abnormal payments", (repository: SupabaseAdminRepository) => repository.listAbnormalPayments("admin-1")],
    ["user detail", (repository: SupabaseAdminRepository) => repository.getUserDetail("admin-1", "user-1")],
    ["users", (repository: SupabaseAdminRepository) => repository.listUsers("admin-1", {})],
    ["user demands", (repository: SupabaseAdminRepository) => repository.listUserDemands("admin-1", "user-1")],
    ["user orders", (repository: SupabaseAdminRepository) => repository.listUserOrders("admin-1", "user-1")],
    ["user audit logs", (repository: SupabaseAdminRepository) => repository.listAuditLogs("admin-1", { userId: "user-1" })],
  ])("throws backend errors for %s", async (_table, listFn) => {
    const service = new FakeAdminListService({
      data: null,
      error: { message: "database unavailable" },
    });

    await expect(listFn(createRepository(service))).rejects.toThrow(
      "database unavailable",
    );
  });
});
