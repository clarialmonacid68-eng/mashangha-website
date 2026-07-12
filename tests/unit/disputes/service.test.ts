import { describe, expect, it } from "vitest";

import {
  getWorkspaceDisputeDetail,
  listWorkspaceDisputeEvidence,
} from "@/lib/domain/disputes/service";
import { SupabaseDisputeRepository } from "@/lib/domain/disputes/repositories/supabase";

type QueryResult = {
  data: unknown[] | null;
  error: { message: string } | null;
};

type SingleQueryResult = {
  data: unknown | null;
  error: { message: string } | null;
};

class FakeDisputeQueryService {
  readonly calls: Array<{ method: string; value: unknown }> = [];
  private resultIndex = 0;

  constructor(
    result:
      | QueryResult
      | SingleQueryResult
      | Array<QueryResult | SingleQueryResult> = {
        data: null,
        error: null,
      },
  ) {
    this.results = Array.isArray(result) ? result : [result];
  }

  private readonly results: Array<QueryResult | SingleQueryResult>;

  private nextResult() {
    const result = this.results[this.resultIndex] ?? this.results.at(-1)!;
    this.resultIndex += 1;
    return result;
  }

  from(table: string) {
    this.calls.push({ method: "from", value: table });
    return this;
  }

  select(columns: string) {
    this.calls.push({ method: "select", value: columns });
    return this;
  }

  eq(column: string, value: unknown) {
    this.calls.push({ method: "eq", value: { column, value } });
    return this;
  }

  order(column: string, options: { ascending: boolean }) {
    this.calls.push({ method: "order", value: { column, options } });
    return Promise.resolve(this.nextResult() as QueryResult);
  }

  single() {
    this.calls.push({ method: "single", value: null });
    return Promise.resolve(this.nextResult() as SingleQueryResult);
  }

  maybeSingle() {
    this.calls.push({ method: "maybeSingle", value: null });
    return Promise.resolve(this.nextResult() as SingleQueryResult);
  }
}

describe("workspace dispute read services", () => {
  it("gets workspace dispute detail", async () => {
    const service = new FakeDisputeQueryService([
      {
        data: { id: "dispute-1", order_id: "order-1", status: "open" },
        error: null,
      },
      {
        data: { customer_id: "actor-1", developer_id: "developer-1" },
        error: null,
      },
    ]);

    await expect(
      getWorkspaceDisputeDetail(
        "actor-1",
        "dispute-1",
        new SupabaseDisputeRepository(service as never),
      ),
    ).resolves.toEqual({
      id: "dispute-1",
      order_id: "order-1",
      status: "open",
    });

    expect(service.calls).toContainEqual({
      method: "from",
      value: "disputes",
    });
    expect(service.calls).toContainEqual({
      method: "select",
      value:
        "id, order_id, opened_by, reason, requested_resolution, status, resolution_notes, created_at",
    });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "id", value: "dispute-1" },
    });
    expect(service.calls).toContainEqual({ method: "maybeSingle", value: null });
    expect(service.calls).toContainEqual({ method: "from", value: "orders" });
    expect(service.calls).toContainEqual({
      method: "select",
      value: "customer_id, developer_id",
    });
  });

  it("hides dispute detail from actors outside the order", async () => {
    const service = new FakeDisputeQueryService([
      {
        data: { id: "dispute-1", order_id: "order-1", status: "open" },
        error: null,
      },
      {
        data: { customer_id: "customer-1", developer_id: "developer-1" },
        error: null,
      },
    ]);

    await expect(
      getWorkspaceDisputeDetail(
        "outsider-1",
        "dispute-1",
        new SupabaseDisputeRepository(service as never),
      ),
    ).resolves.toBeNull();
  });

  it("lists workspace dispute evidence oldest first", async () => {
    const service = new FakeDisputeQueryService([
      {
        data: { id: "dispute-1", order_id: "order-1", status: "open" },
        error: null,
      },
      {
        data: { customer_id: "actor-1", developer_id: "developer-1" },
        error: null,
      },
      { data: [], error: null },
    ]);

    await expect(
      listWorkspaceDisputeEvidence(
        "actor-1",
        "dispute-1",
        new SupabaseDisputeRepository(service as never),
      ),
    ).resolves.toEqual([]);

    expect(service.calls).toContainEqual({
      method: "from",
      value: "dispute_evidence",
    });
    expect(service.calls).toContainEqual({
      method: "select",
      value: "id, storage_path, description, submitted_by, created_at",
    });
    expect(service.calls).toContainEqual({
      method: "eq",
      value: { column: "dispute_id", value: "dispute-1" },
    });
    expect(service.calls).toContainEqual({
      method: "order",
      value: { column: "created_at", options: { ascending: true } },
    });
  });

  it("throws backend errors for dispute detail", async () => {
    const service = new FakeDisputeQueryService({
      data: null,
      error: { message: "database unavailable" },
    });

    await expect(
      getWorkspaceDisputeDetail(
        "actor-1",
        "dispute-1",
        new SupabaseDisputeRepository(service as never),
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("throws backend errors for dispute evidence", async () => {
    const service = new FakeDisputeQueryService([
      {
        data: { id: "dispute-1", order_id: "order-1", status: "open" },
        error: null,
      },
      {
        data: { customer_id: "actor-1", developer_id: "developer-1" },
        error: null,
      },
      { data: null, error: { message: "database unavailable" } },
    ]);

    await expect(
      listWorkspaceDisputeEvidence(
        "actor-1",
        "dispute-1",
        new SupabaseDisputeRepository(service as never),
      ),
    ).rejects.toThrow("database unavailable");
  });
});
