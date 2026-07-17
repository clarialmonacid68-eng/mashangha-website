import { describe, expect, it, vi } from "vitest";

import { withTransaction } from "@/lib/db/postgres/transaction";

function harness() {
  const client = {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    release: vi.fn(),
  };
  const pool = { connect: vi.fn().mockResolvedValue(client) };
  return { client, pool };
}

describe("withTransaction", () => {
  it("commits and releases after success", async () => {
    const { client, pool } = harness();
    await expect(
      withTransaction(pool, async () => "ok"),
    ).resolves.toBe("ok");
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "COMMIT",
    ]);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back and releases after failure", async () => {
    const { client, pool } = harness();
    await expect(
      withTransaction(pool, async () => {
        throw new Error("write_failed");
      }),
    ).rejects.toThrow("write_failed");
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      "ROLLBACK",
    ]);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("preserves the original failure when rollback also fails", async () => {
    const { client, pool } = harness();
    client.query.mockImplementation(async (sql: string) => {
      if (sql === "ROLLBACK") throw new Error("rollback_failed");
      return { rows: [] };
    });
    const original = new Error("write_failed");
    await expect(
      withTransaction(pool, async () => {
        throw original;
      }),
    ).rejects.toMatchObject({
      cause: original,
      message: "transaction_rollback_failed",
    });
    expect(client.release).toHaveBeenCalledOnce();
  });
});
