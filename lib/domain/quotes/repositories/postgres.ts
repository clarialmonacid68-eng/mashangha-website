import type { PoolClient, QueryResult, QueryResultRow } from "pg";

import { getPostgresPool } from "@/lib/db/postgres/pool";
import { withTransaction } from "@/lib/db/postgres/transaction";
import { runQuoteOperation } from "@/lib/domain/quotes/errors";
import type { CustomerDemandQuote, DeveloperQuote, OrderRow, QuoteInput, QuoteRepository, QuoteRow } from "@/lib/domain/quotes/repository";

type Executor = { query<Row extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<Row>> };
type Database = Executor & { connect(): Promise<Pick<PoolClient, "query" | "release">> };
type DemandRow = { customer_id: string; id: string; is_suspended: boolean; status: string };
type SelectedQuote = { amount_cents: number | string; demand_id: string; developer_id: string; expires_at: Date | string | null; id: string; status: string };

export class PostgresQuoteRepository implements QuoteRepository {
  constructor(private readonly db: Database = getPostgresPool()) {}

  create(actorId: string, demandId: string, input: QuoteInput) {
    return runQuoteOperation("quote_create", () => withTransaction(this.db, async (client) => {
      const developer = await client.query(`select p.id from public.profiles p join public.developer_profiles dp on dp.user_id=p.id where p.id=$1 and not p.is_suspended and dp.review_status='approved'`, [actorId]);
      if (!developer.rows[0]) throw new Error("quote_developer_not_approved");
      const demandResult = await client.query<DemandRow>(`select id,customer_id,status,is_suspended from public.demands where id=$1 for update`, [demandId]);
      const demand = demandResult.rows[0];
      if (!demand || demand.status !== "published" || demand.is_suspended) throw new Error("quote_demand_not_open");
      if (demand.customer_id === actorId) throw new Error("quote_own_demand_forbidden");
      const result = await client.query<QuoteRow & QueryResultRow>(`insert into public.quotes (demand_id,developer_id,amount_cents,delivery_days,expires_at,proposal,status) values ($1,$2,$3,$4,$5,$6,'active') returning *`, [demandId, actorId, input.amountCents, input.deliveryDays, input.expiresAt, input.proposal]);
      if (!result.rows[0]) throw new Error("quote_repository_failed");
      return result.rows[0];
    }));
  }

  selectForOrder(actorId: string, quoteId: string) {
    return runQuoteOperation("quote_select", () => withTransaction(this.db, async (client) => {
      if (!(await client.query("select id from public.profiles where id=$1 and not is_suspended", [actorId])).rows[0]) throw new Error("quote_actor_unavailable");
      const reference = await client.query<{ demand_id: string }>("select demand_id from public.quotes where id=$1", [quoteId]);
      if (!reference.rows[0]) throw new Error("quote_not_found");
      const demand = (await client.query<DemandRow>("select id,customer_id,status,is_suspended from public.demands where id=$1 for update", [reference.rows[0].demand_id])).rows[0];
      const quote = (await client.query<SelectedQuote>("select id,demand_id,developer_id,amount_cents,status,expires_at from public.quotes where id=$1 for update", [quoteId])).rows[0];
      if (!demand || !quote) throw new Error("quote_not_found");
      if (demand.customer_id !== actorId) throw new Error("quote_selection_forbidden");
      if (quote.status !== "active") throw new Error("quote_not_active");
      if (quote.expires_at && new Date(quote.expires_at).getTime() <= Date.now()) throw new Error("quote_expired");
      if (demand.status !== "published" || demand.is_suspended) throw new Error("quote_demand_not_open");
      if (demand.customer_id === quote.developer_id) throw new Error("quote_own_selection_forbidden");
      await client.query("update public.quotes set status='selected' where id=$1", [quoteId]);
      await client.query("update public.quotes set status='rejected' where demand_id=$1 and id<>$2 and status='active'", [quote.demand_id, quoteId]);
      const order = await client.query<OrderRow & QueryResultRow>(`insert into public.orders (customer_id,developer_id,demand_id,quote_id,amount_cents,commission_bps,status) values ($1,$2,$3,$4,$5,1000,'in_progress') returning *`, [demand.customer_id, quote.developer_id, demand.id, quote.id, quote.amount_cents]);
      await client.query("update public.demands set status='matched', matched_at=now() where id=$1", [demand.id]);
      if (!order.rows[0]) throw new Error("quote_repository_failed");
      return order.rows[0];
    }));
  }

  listForCustomerDemand(demandId: string) { return runQuoteOperation("quote_customer_list", async () => (await this.db.query<CustomerDemandQuote & QueryResultRow>("select id,amount_cents,delivery_days,proposal,status,developer_id from public.quotes where demand_id=$1 order by amount_cents asc", [demandId])).rows); }
  listDeveloper(developerId: string) { return runQuoteOperation("quote_developer_list", async () => (await this.db.query<DeveloperQuote & QueryResultRow>(`select q.id,q.amount_cents,q.delivery_days,q.proposal,q.status,q.expires_at,json_build_object('title',d.title) as demands from public.quotes q join public.demands d on d.id=q.demand_id where q.developer_id=$1 order by q.created_at desc`, [developerId])).rows); }
}
