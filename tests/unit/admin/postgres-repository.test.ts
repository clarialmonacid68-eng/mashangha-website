import { beforeEach, describe, expect, it, vi } from "vitest";

import { PostgresAdminRepository } from "@/lib/domain/admin/repositories/postgres";

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

function database(query: ReturnType<typeof vi.fn>) {
  return {
    connect: vi.fn(async () => ({ query, release: vi.fn() })),
    query,
  };
}

function joinedSql(query: ReturnType<typeof vi.fn>) {
  return query.mock.calls.map(([sql]) => String(sql)).join("\n");
}

describe("PostgresAdminRepository", () => {
  it("uses explicit bounded columns and escaped user filters after admin verification", async () => {
    const query = vi.fn(async (sql: string, _values?: unknown[]) => {
      void _values;
      if (sql.includes("admin_profile")) {
        return { rowCount: 1, rows: [{ id: "admin-1" }] };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = new PostgresAdminRepository(database(query) as never);

    await repository.listUsers("admin-1", {
      developerStatus: "approved",
      keyword: "Ada%_\\Lovelace",
      role: "developer",
      suspended: false,
      userId: "user-1",
    });

    const listCall = query.mock.calls.find(([sql]) =>
      String(sql).includes("from public.profiles profile"),
    );
    expect(listCall).toBeDefined();
    expect(listCall?.[0]).not.toMatch(/select\s+\*/i);
    expect(listCall?.[0]).toContain("limit 50");
    expect(listCall?.[0]).toContain("escape '\\'");
    expect(listCall?.[1]).toEqual([
      "user-1",
      "%Ada\\%\\_\\\\Lovelace%",
      false,
      "developer",
      "approved",
    ]);
  });

  it("verifies the administrator before every common read model", async () => {
    const query = vi.fn(async (sql: string, _values?: unknown[]) => {
      void _values;
      if (sql.includes("admin_profile")) {
        return { rowCount: 1, rows: [{ id: "admin-1" }] };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = new PostgresAdminRepository(database(query) as never);

    await repository.getUserDetail("admin-1", "user-1");
    await repository.listUserDemands("admin-1", "user-1");
    await repository.listUserOrders("admin-1", "user-1");
    await repository.listAuditLogs("admin-1", { userId: "user-1" });
    await repository.listSuspendedProfiles("admin-1");
    await repository.listAbnormalPayments("admin-1");

    const sql = joinedSql(query);
    expect(query.mock.calls.filter(([statement]) => String(statement).includes("admin_profile"))).toHaveLength(6);
    expect(sql).not.toMatch(/select\s+\*/i);
    expect(sql).toContain("limit 40");
    expect(sql).toContain("limit 20");
  });

  it("rejects a non-administrator before reading protected data", async () => {
    const query = vi.fn(async () => ({ rowCount: 0, rows: [] }));
    const repository = new PostgresAdminRepository(database(query) as never);

    await expect(repository.listUsers("user-1", {})).rejects.toThrow(
      "admin_forbidden",
    );

    expect(query).toHaveBeenCalledTimes(1);
  });

  it("rejects administrator self-suspension inside a rolled-back transaction", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("admin_role.role='admin'") && sql.includes("for update")) {
        return {
          rowCount: 2,
          rows: [
            { id: "admin-1", is_suspended: false },
            { id: "admin-2", is_suspended: false },
          ],
        };
      }
      if (sql.includes("from public.profiles where id=$1 for update")) {
        return {
          rowCount: 1,
          rows: [{ id: "admin-1", is_suspended: false }],
        };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = new PostgresAdminRepository(database(query) as never);

    await expect(
      repository.setUserSuspension(
        "admin-1",
        "admin-1",
        true,
        "unsafe test",
      ),
    ).rejects.toThrow("admin_self_suspension_forbidden");

    const sql = joinedSql(query);
    expect(sql).toContain("ROLLBACK");
    expect(sql).not.toContain("update public.profiles");
    expect(sql).not.toContain("insert into public.audit_logs");
  });

  it("does not suspend the last active administrator", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("admin_role.role='admin'") && sql.includes("for update")) {
        return {
          rowCount: 1,
          rows: [{ id: "admin-2", is_suspended: false }],
        };
      }
      if (sql.includes("from public.profiles where id=$1 for update")) {
        return {
          rowCount: 1,
          rows: [{ id: "admin-2", is_suspended: false }],
        };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = new PostgresAdminRepository(database(query) as never);

    await expect(
      repository.setUserSuspension(
        "admin-2",
        "admin-2",
        true,
        "unsafe test",
      ),
    ).rejects.toThrow("admin_last_active_forbidden");

    expect(joinedSql(query)).not.toContain("update public.profiles");
  });

  it("updates a user and writes its audit row in one transaction", async () => {
    const query = vi.fn(async (sql: string, _values?: unknown[]) => {
      void _values;
      if (sql.includes("admin_role.role='admin'") && sql.includes("for update")) {
        return {
          rowCount: 2,
          rows: [
            { id: "admin-1", is_suspended: false },
            { id: "admin-2", is_suspended: false },
          ],
        };
      }
      if (sql.includes("from public.profiles where id=$1 for update")) {
        return {
          rowCount: 1,
          rows: [{ id: "user-1", is_suspended: false }],
        };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = new PostgresAdminRepository(database(query) as never);

    await repository.setUserSuspension(
      "admin-1",
      "user-1",
      true,
      "repeated abuse",
    );

    const calls = query.mock.calls.map(([sql, values]) => ({
      sql: String(sql),
      values,
    }));
    const update = calls.findIndex(({ sql }) =>
      sql.includes("update public.profiles"),
    );
    const audit = calls.findIndex(({ sql }) =>
      sql.includes("insert into public.audit_logs"),
    );
    expect(update).toBeGreaterThan(-1);
    expect(audit).toBeGreaterThan(update);
    expect(calls[audit]?.values).toEqual([
      "admin-1",
      "user.suspend",
      "profile",
      "user-1",
      JSON.stringify({ note: "repeated abuse" }),
    ]);
    expect(calls.at(-1)?.sql).toBe("COMMIT");
  });

  it("records abnormal-payment review as audit-only", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("admin_profile")) {
        return { rowCount: 1, rows: [{ id: "admin-1" }] };
      }
      if (sql.includes("from public.payments") && sql.includes("for update")) {
        return {
          rowCount: 1,
          rows: [{ id: "payment-1", status: "failed" }],
        };
      }
      return { rowCount: 1, rows: [] };
    });
    const repository = new PostgresAdminRepository(database(query) as never);

    await repository.recordPaymentReview(
      "admin-1",
      "payment-1",
      "provider confirmed failure",
    );

    const sql = joinedSql(query).toLowerCase();
    expect(sql).toContain("for update of admin_profile");
    expect(sql).toContain("insert into public.audit_logs");
    expect(sql).not.toContain("update public.payments");
    expect(sql).not.toContain("insert into public.refunds");
    expect(sql).not.toContain("insert into public.profit_shares");
    expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
  });

  it("rejects payment review unless the historical payment is failed or closed", async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes("admin_profile")) {
        return { rowCount: 1, rows: [{ id: "admin-1" }] };
      }
      if (sql.includes("from public.payments") && sql.includes("for update")) {
        return {
          rowCount: 1,
          rows: [{ id: "payment-1", status: "succeeded" }],
        };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = new PostgresAdminRepository(database(query) as never);

    await expect(
      repository.recordPaymentReview(
        "admin-1",
        "payment-1",
        "should not be allowed",
      ),
    ).rejects.toThrow("admin_payment_review_state_invalid");

    expect(joinedSql(query)).not.toContain("insert into public.audit_logs");
    expect(query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });
});
