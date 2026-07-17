// @vitest-environment node
import { randomUUID } from "node:crypto";

import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { NotificationRepository } from "@/lib/notifications/types";
import { PostgresNotificationRepository } from "@/lib/notifications/repositories/postgres";

const connectionString = process.env.DOMESTIC_NOTIFICATION_TEST_DATABASE_URL;
const integrationDescribe = connectionString ? describe : describe.skip;

if (connectionString) {
  const url = new URL(connectionString);
  const loopback = new Set(["127.0.0.1", "localhost", "::1"]);
  if (
    !loopback.has(url.hostname) ||
    url.pathname !== "/mshcode_domestic_notification_test" ||
    url.search
  ) {
    throw new Error("refusing_unsafe_domestic_notification_test_database_url");
  }
}

const pool = connectionString
  ? new Pool({ connectionString, max: 5, ssl: false })
  : undefined;
const repository: NotificationRepository | undefined = pool
  ? new PostgresNotificationRepository(pool as never)
  : undefined;
const identities: string[] = [];
let recipientA: string;
let recipientB: string;
let suspendedRecipient: string;

async function createActor(label: string) {
  const id = randomUUID();
  identities.push(id);
  await pool!.query(
    "select identity_id from public.create_domestic_identity_with_customer_role($1,$2,$3,'active',null,null)",
    [
      id,
      `${label}-${id}@example.invalid`,
      "pbkdf2_sha256$1$synthetic$notification",
    ],
  );
  return id;
}

beforeAll(async () => {
  if (!pool || !repository) throw new Error("notification_test_database_required");
  recipientA = await createActor("notification-a");
  recipientB = await createActor("notification-b");
  suspendedRecipient = await createActor("notification-suspended");
  await pool.query("update public.profiles set is_suspended=true where id=$1", [
    suspendedRecipient,
  ]);
});

afterAll(async () => {
  if (!pool) return;
  await pool.query(
    "delete from public.notifications where recipient_id=any($1::uuid[]) or actor_id=any($1::uuid[])",
    [identities],
  );
  await pool.query("delete from public.auth_identities where id=any($1::uuid[])", [
    identities,
  ]);
  await pool.end();
});

integrationDescribe("PostgreSQL notification workflow", () => {
  it("deduplicates events and isolates every recipient", async () => {
    const first = await repository!.createInApp({
      actorId: recipientB,
      body: "Synthetic private notification body.",
      eventKey: "message:synthetic-1",
      metadata: { orderId: "synthetic-order-1" },
      recipientId: recipientA,
      title: "Synthetic notification",
      type: "message_created",
    });
    const duplicate = await repository!.createInApp({
      actorId: recipientB,
      eventKey: "message:synthetic-1",
      recipientId: recipientA,
      title: "Replacement content must not win",
      type: "message_created",
    });
    const systemNotification = await repository!.createInApp({
      eventKey: "demand:synthetic-2:reviewed",
      recipientId: recipientB,
      title: "Synthetic system notification",
      type: "demand_reviewed",
    });

    expect(duplicate).toMatchObject({ id: first.id, title: first.title });
    expect(systemNotification.actorId).toBeNull();
    await expect(repository!.listForRecipient(recipientA)).resolves.toEqual([
      expect.objectContaining({ id: first.id, recipientId: recipientA }),
    ]);
    await expect(repository!.listForRecipient(recipientB)).resolves.toEqual([
      expect.objectContaining({ id: systemNotification.id, recipientId: recipientB }),
    ]);

    await expect(
      repository!.createInApp({
        eventKey: "missing:recipient",
        recipientId: randomUUID(),
        title: "Missing recipient",
        type: "message_created",
      }),
    ).rejects.toThrow("notification_recipient_unavailable");
    await expect(
      repository!.createInApp({
        eventKey: "suspended:recipient",
        recipientId: suspendedRecipient,
        title: "Suspended recipient",
        type: "message_created",
      }),
    ).rejects.toThrow("notification_recipient_unavailable");

    const state = await pool!.query<{
      notifications: string;
      payments: string;
      profit_shares: string;
      refunds: string;
    }>(
      `select
        (select count(*)::text from public.notifications where recipient_id=$1 and event_key='message:synthetic-1') notifications,
        (select count(*)::text from public.payments) payments,
        (select count(*)::text from public.refunds) refunds,
        (select count(*)::text from public.profit_shares) profit_shares`,
      [recipientA],
    );
    expect(state.rows[0]).toEqual({
      notifications: "1",
      payments: "0",
      profit_shares: "0",
      refunds: "0",
    });
  });
});
