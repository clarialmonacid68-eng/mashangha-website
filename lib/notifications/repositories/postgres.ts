import type { PoolClient, QueryResult, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import { withTransaction } from "@/lib/db/postgres/transaction";
import { runNotificationOperation } from "@/lib/notifications/errors";
import type {
  InAppNotification,
  MarketplaceNotificationEvent,
  NotificationRepository,
} from "@/lib/notifications/types";

type Executor = {
  query<Row extends QueryResultRow = QueryResultRow>(
    sql: string,
    values?: unknown[],
  ): Promise<QueryResult<Row>>;
};

type Database = Executor & {
  connect(): Promise<Pick<PoolClient, "query" | "release">>;
};

type NotificationRow = QueryResultRow & {
  actor_id: string | null;
  body: string | null;
  created_at: Date | string;
  event_key: string;
  event_type: MarketplaceNotificationEvent["type"];
  id: string;
  metadata: Record<string, unknown> | null;
  read_at: Date | string | null;
  recipient_id: string;
  title: string;
};

const columns =
  "id,recipient_id,actor_id,event_key,event_type,title,body,metadata,read_at,created_at";

function toIso(value: Date | string) {
  return value instanceof Date ? value.toISOString() : value;
}

function mapNotification(row: NotificationRow): InAppNotification {
  return {
    actorId: row.actor_id,
    body: row.body,
    createdAt: toIso(row.created_at),
    eventKey: row.event_key,
    id: row.id,
    metadata: row.metadata ?? {},
    readAt: row.read_at ? toIso(row.read_at) : null,
    recipientId: row.recipient_id,
    title: row.title,
    type: row.event_type,
  };
}

export class PostgresNotificationRepository implements NotificationRepository {
  constructor(private readonly db: Database = getPostgresPool()) {}

  listForRecipient(recipientId: string, limit = 50) {
    return runNotificationOperation("notification_recipient_list", async () => {
      const result = await this.db.query<NotificationRow>(
        `select ${columns} from public.notifications where recipient_id=$1 order by created_at desc limit $2`,
        [recipientId, Math.min(Math.max(limit, 1), 50)],
      );
      return result.rows.map(mapNotification);
    });
  }

  createInApp(event: MarketplaceNotificationEvent) {
    return runNotificationOperation("notification_create", () =>
      withTransaction(this.db, async (client) => {
        await requireAvailableProfile(
          client,
          event.recipientId,
          "notification_recipient_unavailable",
        );
        if (event.actorId) {
          await requireAvailableProfile(
            client,
            event.actorId,
            "notification_actor_unavailable",
          );
        }

        const values = [
          event.recipientId,
          event.actorId ?? null,
          event.eventKey,
          event.type,
          event.title,
          event.body ?? null,
          JSON.stringify(event.metadata ?? {}),
        ];
        const inserted = await client.query<NotificationRow>(
          `insert into public.notifications (recipient_id,actor_id,event_key,event_type,title,body,metadata) values ($1,$2,$3,$4,$5,$6,$7::jsonb) on conflict (recipient_id,event_key) do nothing returning ${columns}`,
          values,
        );
        let notification = inserted.rows[0];

        if (!notification) {
          const existing = await client.query<NotificationRow>(
            `select ${columns} from public.notifications where recipient_id=$1 and event_key=$2 limit 1`,
            [event.recipientId, event.eventKey],
          );
          notification = existing.rows[0];
        }

        if (!notification) throw new Error("notification_not_found");
        return mapNotification(notification);
      }),
    );
  }
}

async function requireAvailableProfile(
  executor: Executor,
  id: string,
  error: string,
) {
  const result = await executor.query(
    "select id from public.profiles where id=$1 and not is_suspended for share",
    [id],
  );
  if (!result.rows[0]) throw new Error(error);
}
