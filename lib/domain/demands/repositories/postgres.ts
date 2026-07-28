import type { PoolClient, QueryResult, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import { withTransaction } from "@/lib/db/postgres/transaction";
import { runDemandOperation } from "@/lib/domain/demands/errors";
import type { DemandFilters } from "@/lib/domain/demands/schema";
import type { AdminDemand, CustomerDemand, DemandQuoteContext, DemandRepository, DemandReviewDecision, DemandRow, ParsedDemandInput, PublishedDemand, PublishedDemandDetail } from "@/lib/domain/demands/repository";

type Executor = { query<Row extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<Row>> };
type Database = Executor & { connect(): Promise<Pick<PoolClient, "query" | "release">> };

const actorSql = "select id from public.profiles where id = $1 and not is_suspended for update";
const demandColumns = "id, customer_id, title, description, budget_min_cents, budget_max_cents, expected_delivery_date, status, published_at, created_at, updated_at, project_type, expected_delivery_days, cooperation_mode, review_notes, matched_at, closed_at, is_suspended";

export class PostgresDemandRepository implements DemandRepository {
  constructor(private readonly db: Database = getPostgresPool()) {}

  createDraft(actorId: string, input: ParsedDemandInput) {
    return runDemandOperation("demand_create", () => withTransaction(this.db, async (client) => {
      await requireActor(client, actorId);
      const result = await client.query<DemandRow & QueryResultRow>(`
        insert into public.demands (customer_id, title, description, project_type, budget_min_cents, budget_max_cents, expected_delivery_days, cooperation_mode, status)
        values ($1,$2,$3,$4,$5,$6,$7,$8,'draft') returning *
      `, [actorId, input.title, input.description, input.projectType, input.budgetMinCents, input.budgetMaxCents, input.expectedDeliveryDays, input.cooperationMode]);
      const demand = result.rows[0];
      if (!demand) throw new Error("demand_repository_failed");
      if (input.attachments.length) {
        await client.query(`
          insert into public.demand_attachments (demand_id, owner_id, storage_path, file_name, content_type, size_bytes)
          select $1, $2, value.storage_path, value.file_name, value.content_type, value.size_bytes
          from jsonb_to_recordset($3::jsonb) as value(storage_path text, file_name text, content_type text, size_bytes bigint)
        `, [demand.id, actorId, JSON.stringify(input.attachments.map((item) => ({ storage_path: item.storagePath, file_name: item.fileName, content_type: item.contentType ?? null, size_bytes: item.sizeBytes })))]);
      }
      return demand;
    }));
  }

  getAuthorizedAttachment(actorId: string, demandId: string, storagePath: string) {
    return this.one<{ storage_path: string } & QueryResultRow>(
      "demand_attachment_access",
      `select attachment.storage_path
       from public.demand_attachments attachment
       join public.profiles actor on actor.id=$1 and not actor.is_suspended
       left join public.user_roles admin_role on admin_role.user_id=actor.id and admin_role.role='admin'
       where attachment.demand_id=$2
         and attachment.storage_path=$3
         and (attachment.owner_id=$1 or admin_role.user_id is not null)
       limit 1`,
      [actorId, demandId, storagePath],
    );
  }

  updateDraft(actorId: string, demandId: string, input: ParsedDemandInput) {
    return this.updateOwned("demand_update", actorId, demandId, "draft", `title=$3, description=$4, project_type=$5, budget_min_cents=$6, budget_max_cents=$7, expected_delivery_days=$8, cooperation_mode=$9`, [input.title, input.description, input.projectType, input.budgetMinCents, input.budgetMaxCents, input.expectedDeliveryDays, input.cooperationMode]);
  }
  submitForReview(actorId: string, demandId: string) { return this.updateOwned("demand_submit", actorId, demandId, "draft", "status='pending_review'", []); }
  close(actorId: string, demandId: string) { return this.updateOwned("demand_close", actorId, demandId, ["published", "matched"], "status='closed', closed_at=now()", []); }
  publish(demandId: string) { return this.adminUpdate("demand_publish", demandId, "status='published', published_at=now()"); }
  markMatched(demandId: string) { return this.adminUpdate("demand_match", demandId, "status='matched', matched_at=now()"); }

  listAdmin(adminId: string) {
    return runDemandOperation("demand_admin_list", async () => {
      await requireAdmin(this.db, adminId);
      return (
        await this.db.query<AdminDemand & QueryResultRow>(
          "select id,title,description,status,review_notes,is_suspended,customer_id,created_at from public.demands order by created_at desc limit 50",
        )
      ).rows;
    });
  }

  reviewAdmin(adminId: string, demandId: string, decision: DemandReviewDecision, note: string) {
    return runDemandOperation("demand_admin_review", () =>
      withTransaction(this.db, async (client) => {
        await requireAdmin(client, adminId, true);
        const demand = (
          await client.query<{ id: string; status: string } & QueryResultRow>(
            "select id,status from public.demands where id=$1 for update",
            [demandId],
          )
        ).rows[0];
        if (!demand) throw new Error("demand_not_found");
        if (demand.status !== "pending_review") {
          throw new Error("demand_review_state_invalid");
        }
        const approve = decision === "approve";
        await client.query(
          "update public.demands set status=$2::public.demand_status,review_notes=$3,published_at=case when $2::public.demand_status='published' then now() else null end where id=$1",
          [demandId, approve ? "published" : "closed", note],
        );
        await audit(client, adminId, `demand.${decision}`, demandId, { note });
      }),
    );
  }

  setAdminSuspended(adminId: string, demandId: string, suspended: boolean, note: string) {
    return runDemandOperation("demand_admin_suspension", () =>
      withTransaction(this.db, async (client) => {
        await requireAdmin(client, adminId, true);
        const demand = (
          await client.query<{ id: string } & QueryResultRow>(
            "select id from public.demands where id=$1 for update",
            [demandId],
          )
        ).rows[0];
        if (!demand) throw new Error("demand_not_found");
        await client.query(
          "update public.demands set is_suspended=$2 where id=$1",
          [demandId, suspended],
        );
        await audit(
          client,
          adminId,
          suspended ? "demand.suspend" : "demand.resume",
          demandId,
          { note },
        );
      }),
    );
  }

  async listCustomer(actorId: string) { return this.rows<CustomerDemand & QueryResultRow>("demand_customer_list", "select id,title,description,status,created_at from public.demands where customer_id=$1 order by created_at desc", [actorId]); }
  async getCustomerQuoteContext(actorId: string, demandId: string) { return this.one<DemandQuoteContext & QueryResultRow>("demand_quote_context", "select id,title,status from public.demands where customer_id=$1 and id=$2 limit 1", [actorId, demandId]); }
  async getPublishedDetail(demandId: string) { return this.one<PublishedDemandDetail & QueryResultRow>("demand_public_detail", "select title,description,project_type,cooperation_mode,budget_min_cents,budget_max_cents,expected_delivery_days,published_at from public.demands where id=$1 and status='published' and not is_suspended limit 1", [demandId]); }

  listPublished(filters: DemandFilters) {
    const where = ["status='published'", "not is_suspended"];
    const values: unknown[] = [];
    const add = (sql: string, value: unknown) => { values.push(value); where.push(sql.replace("?", `$${values.length}`)); };
    if (filters.projectType) add("project_type=?", filters.projectType);
    if (filters.budgetMaxCents) add("budget_min_cents<=?", filters.budgetMaxCents);
    if (filters.maxDeliveryDays) add("expected_delivery_days<=?", filters.maxDeliveryDays);
    if (filters.keyword) {
      const pattern = `%${escapeLike(filters.keyword)}%`;
      values.push(pattern, pattern);
      where.push(`(title ilike $${values.length - 1} escape '\\' or description ilike $${values.length} escape '\\')`);
    }
    if (filters.publishedWithinDays) add("published_at>=now()-(?::integer * interval '1 day')", filters.publishedWithinDays);
    return this.rows<PublishedDemand>("demand_public_list", `select id,title,description,project_type,cooperation_mode,budget_min_cents,budget_max_cents,expected_delivery_days,published_at from public.demands where ${where.join(" and ")} order by published_at desc limit 24`, values);
  }

  private updateOwned(operation: string, actorId: string, demandId: string, statuses: string | string[], assignment: string, extra: unknown[]) {
    const allowed = Array.isArray(statuses) ? statuses : [statuses];
    return runDemandOperation(operation, async () => {
      const result = await this.db.query<DemandRow & QueryResultRow>(`update public.demands set ${assignment} where customer_id=$1 and id=$2 and status=any($${extra.length + 3}::public.demand_status[]) returning ${demandColumns}`, [actorId, demandId, ...extra, allowed]);
      if (!result.rows[0]) throw new Error("demand_not_editable");
      return result.rows[0];
    });
  }
  private adminUpdate(operation: string, id: string, assignment: string) { return runDemandOperation(operation, async () => { const result = await this.db.query<DemandRow & QueryResultRow>(`update public.demands set ${assignment} where id=$1 returning ${demandColumns}`, [id]); if (!result.rows[0]) throw new Error("demand_not_found"); return result.rows[0]; }); }
  private rows<Row extends QueryResultRow = QueryResultRow>(operation: string, sql: string, values: unknown[]) { return runDemandOperation(operation, async () => (await this.db.query<Row>(sql, values)).rows); }
  private one<Row extends QueryResultRow = QueryResultRow>(operation: string, sql: string, values: unknown[]) { return runDemandOperation(operation, async () => (await this.db.query<Row>(sql, values)).rows[0] ?? null); }
}

async function requireActor(client: Executor, actorId: string) { if (!(await client.query(actorSql, [actorId])).rows[0]) throw new Error("demand_actor_unavailable"); }
function escapeLike(value: string) { return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_"); }
async function requireAdmin(client: Executor, adminId: string, lock = false) {
  const result = await client.query(
    `select admin_profile.id from public.profiles admin_profile join public.user_roles admin_role on admin_role.user_id=admin_profile.id and admin_role.role='admin' where admin_profile.id=$1 and not admin_profile.is_suspended ${lock ? "for update of admin_profile" : ""}`,
    [adminId],
  );
  if (!result.rows[0]) throw new Error("demand_admin_forbidden");
}
async function audit(client: Executor, actorId: string, action: string, entityId: string, metadata: Record<string, unknown>) {
  await client.query(
    "insert into public.audit_logs (actor_id,action,entity_type,entity_id,metadata) values ($1,$2,$3,$4,$5::jsonb)",
    [actorId, action, "demand", entityId, JSON.stringify(metadata)],
  );
}
