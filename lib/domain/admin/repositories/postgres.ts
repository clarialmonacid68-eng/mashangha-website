import type { PoolClient, QueryResult, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import { withTransaction } from "@/lib/db/postgres/transaction";
import { runAdminOperation } from "@/lib/domain/admin/errors";
import type {
  AdminAbnormalPayment,
  AdminAuditFilters,
  AdminAuditInput,
  AdminAuditLog,
  AdminRepository,
  AdminSuspendedProfile,
  AdminUser,
  AdminUserDemand,
  AdminUserFilters,
  AdminUserOrder,
} from "@/lib/domain/admin/repository";

type Executor = {
  query<Row extends QueryResultRow = QueryResultRow>(
    sql: string,
    values?: unknown[],
  ): Promise<QueryResult<Row>>;
};
type Database = Executor & {
  connect(): Promise<Pick<PoolClient, "query" | "release">>;
};
type AdminLockRow = QueryResultRow & {
  id: string;
  is_suspended: boolean;
};

const USER_COLUMNS = `
  profile.id,
  profile.display_name,
  profile.is_suspended,
  profile.created_at,
  profile.updated_at,
  coalesce((
    select json_agg(json_build_object('role', role_row.role) order by role_row.role)
    from public.user_roles role_row
    where role_row.user_id=profile.id
  ), '[]'::json) as user_roles,
  coalesce((
    select json_agg(json_build_object(
      'review_status', developer.review_status,
      'headline', developer.headline,
      'rejection_reason', developer.rejection_reason,
      'skills', developer.skills,
      'reviewed_at', developer.reviewed_at
    ))
    from public.developer_profiles developer
    where developer.user_id=profile.id
  ), '[]'::json) as developer_profiles`;

export class PostgresAdminRepository implements AdminRepository {
  constructor(private readonly db: Database = getPostgresPool()) {}

  listUsers(adminId: string, filters: AdminUserFilters = {}) {
    return this.read("admin_user_list", adminId, async () => {
      const values: unknown[] = [];
      const where: string[] = [];
      if (filters.userId) {
        values.push(filters.userId);
        where.push(`profile.id=$${values.length}`);
      }
      if (filters.keyword) {
        values.push(`%${escapeLike(filters.keyword)}%`);
        where.push(`profile.display_name ilike $${values.length} escape '\\'`);
      }
      if (typeof filters.suspended === "boolean") {
        values.push(filters.suspended);
        where.push(`profile.is_suspended=$${values.length}`);
      }
      if (filters.role) {
        values.push(filters.role);
        where.push(
          `exists (select 1 from public.user_roles filtered_role where filtered_role.user_id=profile.id and filtered_role.role=$${values.length})`,
        );
      }
      if (filters.developerStatus && filters.developerStatus !== "none") {
        values.push(filters.developerStatus);
        where.push(
          `exists (select 1 from public.developer_profiles filtered_developer where filtered_developer.user_id=profile.id and filtered_developer.review_status=$${values.length})`,
        );
      }
      const predicate = where.length ? `where ${where.join(" and ")}` : "";
      const result = await this.db.query(
        `select ${USER_COLUMNS}
         from public.profiles profile
         ${predicate}
         order by profile.updated_at desc
         limit 50`,
        values,
      );
      return result.rows.map(normalizeUser);
    });
  }

  getUserDetail(adminId: string, userId: string) {
    return this.read("admin_user_detail", adminId, async () => {
      const result = await this.db.query(
        `select ${USER_COLUMNS}
         from public.profiles profile
         where profile.id=$1
         limit 1`,
        [userId],
      );
      return result.rows[0] ? normalizeUser(result.rows[0]) : null;
    });
  }

  listUserDemands(adminId: string, userId: string) {
    return this.read("admin_user_demands", adminId, async () => {
      const result = await this.db.query(
        `select id,title,project_type,status,is_suspended,budget_min_cents,budget_max_cents,created_at,published_at,review_notes
         from public.demands
         where customer_id=$1
         order by created_at desc
         limit 100`,
        [userId],
      );
      return result.rows.map(normalizeDemand);
    });
  }

  listUserOrders(adminId: string, userId: string) {
    return this.read("admin_user_orders", adminId, async () => {
      const result = await this.db.query(
        `select order_row.id,order_row.demand_id,order_row.customer_id,order_row.developer_id,
                order_row.status,order_row.amount_cents,order_row.is_frozen,order_row.paid_at,
                order_row.created_at,json_build_object('title',demand.title) as demands
         from public.orders order_row
         join public.demands demand on demand.id=order_row.demand_id
         where order_row.customer_id=$1 or order_row.developer_id=$1
         order by order_row.created_at desc
         limit 100`,
        [userId],
      );
      return result.rows.map(normalizeOrder);
    });
  }

  listAuditLogs(adminId: string, filters: AdminAuditFilters = {}) {
    return this.read("admin_audit_list", adminId, async () => {
      const values: unknown[] = [];
      const where: string[] = [];
      if (filters.userId) {
        values.push(filters.userId);
        where.push(
          `(actor_id=$${values.length} or (entity_type='profile' and entity_id=$${values.length}))`,
        );
      }
      if (filters.entityType) {
        values.push(filters.entityType);
        where.push(`entity_type=$${values.length}`);
      }
      const predicate = where.length ? `where ${where.join(" and ")}` : "";
      const limit = boundedLimit(filters.limit, filters.userId ? 40 : 100);
      const result = await this.db.query(
        `select id,actor_id,action,entity_type,entity_id,metadata,created_at
         from public.audit_logs
         ${predicate}
         order by created_at desc
         limit ${limit}`,
        values,
      );
      return result.rows.map(normalizeAudit);
    });
  }

  listSuspendedProfiles(adminId: string) {
    return this.read("admin_suspended_profiles", adminId, async () => {
      const result = await this.db.query(
        `select id,display_name,is_suspended,updated_at
         from public.profiles
         where is_suspended=true
         order by updated_at desc
         limit 20`,
      );
      return result.rows.map(normalizeSuspendedProfile);
    });
  }

  listAbnormalPayments(adminId: string) {
    return this.read("admin_abnormal_payments", adminId, async () => {
      const result = await this.db.query(
        `select id,order_id,status,amount_cents,provider,updated_at
         from public.payments
         where status in ('failed','closed')
         order by updated_at desc
         limit 20`,
      );
      return result.rows.map(normalizePayment);
    });
  }

  setUserSuspension(
    adminId: string,
    userId: string,
    suspended: boolean,
    note: string,
  ) {
    return runAdminOperation("admin_user_suspension", () =>
      withTransaction(this.db, async (client) => {
        const admins = await lockAdministrators(client);
        const actor = admins.find((admin) => admin.id === adminId);
        if (!actor || actor.is_suspended) throw new Error("admin_forbidden");

        const target = (
          await client.query<AdminLockRow>(
            "select id,is_suspended from public.profiles where id=$1 for update",
            [userId],
          )
        ).rows[0];
        if (!target) throw new Error("admin_user_not_found");

        const targetIsAdmin = admins.some((admin) => admin.id === userId);
        const activeAdminCount = admins.filter(
          (admin) => !admin.is_suspended,
        ).length;
        if (
          suspended &&
          targetIsAdmin &&
          !target.is_suspended &&
          activeAdminCount <= 1
        ) {
          throw new Error("admin_last_active_forbidden");
        }
        if (suspended && adminId === userId) {
          throw new Error("admin_self_suspension_forbidden");
        }

        await client.query(
          "update public.profiles set is_suspended=$2 where id=$1",
          [userId, suspended],
        );
        await insertAudit(client, adminId, {
          action: suspended ? "user.suspend" : "user.unsuspend",
          entityId: userId,
          entityType: "profile",
          metadata: { note },
        });
      }),
    );
  }

  recordPaymentReview(adminId: string, paymentId: string, note: string) {
    return runAdminOperation("admin_payment_review", () =>
      withTransaction(this.db, async (client) => {
        await requireAdmin(client, adminId, true);
        const payment = (
          await client.query<{ id: string; status: string } & QueryResultRow>(
            "select id,status from public.payments where id=$1 for update",
            [paymentId],
          )
        ).rows[0];
        if (!payment) throw new Error("admin_payment_not_found");
        if (payment.status !== "failed" && payment.status !== "closed") {
          throw new Error("admin_payment_review_state_invalid");
        }
        await insertAudit(client, adminId, {
          action: "payment.manual_review",
          entityId: paymentId,
          entityType: "payment",
          metadata: { note },
        });
      }),
    );
  }

  writeAudit(adminId: string, input: AdminAuditInput) {
    return runAdminOperation("admin_audit_write", () =>
      withTransaction(this.db, async (client) => {
        await requireAdmin(client, adminId, true);
        await insertAudit(client, adminId, input);
      }),
    );
  }

  private read<T>(
    operation: string,
    adminId: string,
    callback: () => Promise<T>,
  ) {
    return runAdminOperation(operation, async () => {
      await requireAdmin(this.db, adminId);
      return callback();
    });
  }
}

async function requireAdmin(
  client: Executor,
  adminId: string,
  lock = false,
) {
  const result = await client.query(
    `select admin_profile.id
     from public.profiles admin_profile
     join public.user_roles admin_role
       on admin_role.user_id=admin_profile.id and admin_role.role='admin'
     where admin_profile.id=$1 and not admin_profile.is_suspended
     ${lock ? "for update of admin_profile" : ""}`,
    [adminId],
  );
  if (!result.rows[0]) throw new Error("admin_forbidden");
}

async function lockAdministrators(client: Executor) {
  const result = await client.query<AdminLockRow>(
    "select admin_profile.id,admin_profile.is_suspended from public.profiles admin_profile join public.user_roles admin_role on admin_role.user_id=admin_profile.id where admin_role.role='admin' order by admin_profile.id for update of admin_profile",
  );
  return result.rows;
}

async function insertAudit(
  client: Executor,
  actorId: string,
  input: AdminAuditInput,
) {
  await client.query(
    "insert into public.audit_logs (actor_id,action,entity_type,entity_id,metadata) values ($1,$2,$3,$4,$5::jsonb)",
    [
      actorId,
      input.action,
      input.entityType,
      input.entityId,
      JSON.stringify(input.metadata ?? {}),
    ],
  );
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function boundedLimit(value: number | undefined, fallback: number) {
  if (!Number.isInteger(value)) return fallback;
  return Math.min(Math.max(value ?? fallback, 1), 100);
}

function timestamp(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function optionalTimestamp(value: unknown) {
  return value === null || value === undefined ? null : timestamp(value);
}

function money(value: unknown) {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error("admin_amount_invalid");
  }
  return amount;
}

function normalizeUser(row: QueryResultRow): AdminUser {
  return {
    created_at: optionalTimestamp(row.created_at),
    developer_profiles: Array.isArray(row.developer_profiles)
      ? row.developer_profiles
      : [],
    display_name:
      typeof row.display_name === "string" ? row.display_name : null,
    id: String(row.id),
    is_suspended: Boolean(row.is_suspended),
    updated_at: optionalTimestamp(row.updated_at),
    user_roles: Array.isArray(row.user_roles) ? row.user_roles : [],
  } as AdminUser;
}

function normalizeDemand(row: QueryResultRow): AdminUserDemand {
  return {
    budget_max_cents: money(row.budget_max_cents),
    budget_min_cents: money(row.budget_min_cents),
    created_at: timestamp(row.created_at),
    id: String(row.id),
    is_suspended: Boolean(row.is_suspended),
    project_type: String(row.project_type),
    published_at: optionalTimestamp(row.published_at),
    review_notes:
      typeof row.review_notes === "string" ? row.review_notes : null,
    status: String(row.status),
    title: String(row.title),
  };
}

function normalizeOrder(row: QueryResultRow): AdminUserOrder {
  return {
    amount_cents: money(row.amount_cents),
    created_at: timestamp(row.created_at),
    customer_id: String(row.customer_id),
    demand_id: String(row.demand_id),
    demands: row.demands as AdminUserOrder["demands"],
    developer_id: String(row.developer_id),
    id: String(row.id),
    is_frozen: Boolean(row.is_frozen),
    paid_at: optionalTimestamp(row.paid_at),
    status: String(row.status),
  };
}

function normalizeAudit(row: QueryResultRow): AdminAuditLog {
  return {
    action: String(row.action),
    actor_id: row.actor_id === null ? null : String(row.actor_id),
    created_at: timestamp(row.created_at),
    entity_id: String(row.entity_id),
    entity_type: String(row.entity_type),
    id: typeof row.id === "number" ? row.id : String(row.id),
    metadata: row.metadata ?? {},
  };
}

function normalizeSuspendedProfile(
  row: QueryResultRow,
): AdminSuspendedProfile {
  return {
    display_name:
      typeof row.display_name === "string" ? row.display_name : null,
    id: String(row.id),
    is_suspended: Boolean(row.is_suspended),
    updated_at: timestamp(row.updated_at),
  };
}

function normalizePayment(row: QueryResultRow): AdminAbnormalPayment {
  return {
    amount_cents: money(row.amount_cents),
    id: String(row.id),
    order_id: String(row.order_id),
    provider: String(row.provider),
    status: String(row.status),
    updated_at: timestamp(row.updated_at),
  };
}
