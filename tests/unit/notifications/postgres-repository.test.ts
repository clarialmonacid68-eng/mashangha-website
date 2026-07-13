import { beforeEach, describe, expect, it, vi } from "vitest";

import { PostgresNotificationRepository } from "@/lib/notifications/repositories/postgres";

const row = {
  actor_id: null,
  body: "订单有新消息",
  created_at: "2026-07-13T00:00:00.000Z",
  event_key: "message:message-1",
  event_type: "message_created",
  id: "notification-1",
  metadata: { orderId: "order-1" },
  read_at: null,
  recipient_id: "recipient-1",
  title: "新消息",
};

function database(handler: (sql: string, values?: unknown[]) => unknown) {
  const query = vi.fn(async (sql: string, values?: unknown[]) =>
    handler(sql, values),
  );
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

describe("PostgresNotificationRepository", () => {
  it("lists explicit safe columns for only the requested recipient", async () => {
    const db = database(() => ({ rowCount: 1, rows: [row] }));
    const repository = new PostgresNotificationRepository(db as never);

    await expect(repository.listForRecipient("recipient-1", 100)).resolves.toEqual([
      {
        actorId: null,
        body: row.body,
        createdAt: row.created_at,
        eventKey: row.event_key,
        id: row.id,
        metadata: row.metadata,
        readAt: null,
        recipientId: row.recipient_id,
        title: row.title,
        type: row.event_type,
      },
    ]);

    const [sql, values] = db.query.mock.calls[0] ?? [];
    expect(sql).toContain("where recipient_id=$1");
    expect(sql).toContain("order by created_at desc");
    expect(sql).not.toContain("select *");
    expect(values).toEqual(["recipient-1", 50]);
  });

  it("validates actors and inserts parameterized notifications idempotently", async () => {
    const db = database((sql) => {
      if (sql.includes("from public.profiles")) {
        return { rowCount: 1, rows: [{ id: "profile-1" }] };
      }
      if (sql.includes("insert into public.notifications")) {
        return { rowCount: 1, rows: [row] };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = new PostgresNotificationRepository(db as never);

    await repository.createInApp({
      actorId: "actor-1",
      body: row.body,
      eventKey: row.event_key,
      metadata: row.metadata,
      recipientId: row.recipient_id,
      title: row.title,
      type: "message_created",
    });

    const calls = db.client.query.mock.calls;
    const insert = calls.find(([sql]) => sql.includes("insert into public.notifications"));
    expect(insert?.[0]).toContain(
      "on conflict (recipient_id,event_key) do nothing",
    );
    expect(insert?.[0]).toContain("$7::jsonb");
    expect(insert?.[0]).not.toContain(JSON.stringify(row.metadata));
    expect(insert?.[1]).toEqual([
      row.recipient_id,
      "actor-1",
      row.event_key,
      "message_created",
      row.title,
      row.body,
      JSON.stringify(row.metadata),
    ]);
    expect(calls.at(-1)?.[0]).toBe("COMMIT");
  });

  it("returns the original notification after a duplicate conflict", async () => {
    const db = database((sql) => {
      if (sql.includes("from public.profiles")) {
        return { rowCount: 1, rows: [{ id: "recipient-1" }] };
      }
      if (sql.includes("insert into public.notifications")) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes("from public.notifications")) {
        return { rowCount: 1, rows: [row] };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = new PostgresNotificationRepository(db as never);

    await expect(
      repository.createInApp({
        eventKey: row.event_key,
        recipientId: row.recipient_id,
        title: "replacement title",
        type: "message_created",
      }),
    ).resolves.toMatchObject({ id: row.id, title: row.title });

    expect(
      db.client.query.mock.calls.some(([sql]) =>
        String(sql).toLowerCase().includes("update public.notifications"),
      ),
    ).toBe(false);
  });

  it.each([
    ["recipient", null, "notification_recipient_unavailable"],
    ["actor", "actor-1", "notification_actor_unavailable"],
  ])("rejects an unavailable %s before insert", async (_kind, actorId, error) => {
    let profileChecks = 0;
    const db = database((sql) => {
      if (sql.includes("from public.profiles")) {
        profileChecks += 1;
        const available = actorId && profileChecks === 1;
        return { rowCount: available ? 1 : 0, rows: available ? [{ id: "recipient-1" }] : [] };
      }
      return { rowCount: 0, rows: [] };
    });
    const repository = new PostgresNotificationRepository(db as never);

    await expect(
      repository.createInApp({
        actorId,
        eventKey: row.event_key,
        recipientId: row.recipient_id,
        title: row.title,
        type: "message_created",
      }),
    ).rejects.toThrow(error);

    expect(
      db.client.query.mock.calls.some(([sql]) =>
        String(sql).includes("insert into public.notifications"),
      ),
    ).toBe(false);
    expect(db.client.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
  });
});
