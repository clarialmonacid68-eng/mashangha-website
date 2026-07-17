import { describe, expect, it } from "vitest";

import { SupabaseDemandRepository } from "@/lib/domain/demands/repositories/supabase";
import { SupabaseDeveloperRepository } from "@/lib/domain/developers/repositories/supabase";
import { SupabaseOrderRepository } from "@/lib/domain/orders/repositories/supabase-queries";

type Operation = {
  table: string;
  type: "insert" | "update";
  values: Record<string, unknown>;
};

class FakeGovernanceService {
  readonly operations: Operation[] = [];
  private table = "";

  from(table: string) {
    this.table = table;
    return this;
  }

  select() {
    return this;
  }

  order() {
    return this;
  }

  limit() {
    return Promise.resolve({ data: [], error: null });
  }

  eq() {
    return this;
  }

  maybeSingle() {
    return Promise.resolve({
      data: this.table === "user_roles" ? { user_id: "admin-1" } : null,
      error: null,
    });
  }

  update(values: Record<string, unknown>) {
    this.operations.push({ table: this.table, type: "update", values });
    return this;
  }

  insert(values: Record<string, unknown>) {
    this.operations.push({ table: this.table, type: "insert", values });
    return Promise.resolve({ error: null });
  }

  then(resolve: (value: { error: null }) => unknown) {
    return Promise.resolve({ error: null }).then(resolve);
  }
}

describe("domain-owned Supabase admin governance", () => {
  it("preserves demand review and audit behavior", async () => {
    const service = new FakeGovernanceService();
    const repository = new SupabaseDemandRepository(service as never);

    await repository.reviewAdmin(
      "admin-1",
      "demand-1",
      "approve",
      "verified scope",
    );

    expect(service.operations).toMatchObject([
      {
        table: "demands",
        type: "update",
        values: { review_notes: "verified scope", status: "published" },
      },
      {
        table: "audit_logs",
        type: "insert",
        values: {
          action: "demand.approve",
          actor_id: "admin-1",
          entity_id: "demand-1",
          entity_type: "demand",
        },
      },
    ]);
  });

  it("preserves developer review and audit behavior", async () => {
    const service = new FakeGovernanceService();
    const repository = new SupabaseDeveloperRepository(service as never);

    await repository.reviewAdmin(
      "admin-1",
      "developer-1",
      "reject",
      "incomplete portfolio",
    );

    expect(service.operations).toMatchObject([
      {
        table: "developer_profiles",
        type: "update",
        values: {
          rejection_reason: "incomplete portfolio",
          review_status: "rejected",
        },
      },
      {
        table: "audit_logs",
        type: "insert",
        values: {
          action: "developer.reject",
          actor_id: "admin-1",
          entity_id: "developer-1",
          entity_type: "developer_profile",
        },
      },
    ]);
  });

  it("preserves order freeze and audit behavior", async () => {
    const service = new FakeGovernanceService();
    const repository = new SupabaseOrderRepository(service as never);

    await repository.setAdminFrozen(
      "admin-1",
      "order-1",
      true,
      "dispute investigation",
    );

    expect(service.operations).toMatchObject([
      {
        table: "orders",
        type: "update",
        values: { is_frozen: true },
      },
      {
        table: "audit_logs",
        type: "insert",
        values: {
          action: "order.freeze",
          actor_id: "admin-1",
          entity_id: "order-1",
          entity_type: "order",
        },
      },
    ]);
  });
});
