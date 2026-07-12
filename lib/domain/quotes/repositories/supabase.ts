import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/types";
import type { QuoteRepository } from "@/lib/domain/quotes/repository";

type Service = SupabaseClient<Database>;

export type QuoteInput = {
  amountCents: number;
  deliveryDays: number;
  expiresAt: string;
  proposal: string;
};

type DemandTitleJoin = { title: string | null } | { title: string | null }[] | null;

function normalizeDemandTitleJoin<T extends { demands: DemandTitleJoin }>(
  rows: T[] | null,
) {
  return (
    rows?.map((row) => ({
      ...row,
      demands: Array.isArray(row.demands)
        ? (row.demands[0] ?? null)
        : row.demands,
    })) ?? []
  );
}

function validateQuoteInput(input: QuoteInput) {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw new Error("报价金额必须大于 0");
  }

  if (!Number.isInteger(input.deliveryDays) || input.deliveryDays <= 0) {
    throw new Error("工期必须大于 0");
  }

  if (input.proposal.trim().length < 20) {
    throw new Error("方案说明至少 20 个字符");
  }

  if (Number.isNaN(new Date(input.expiresAt).getTime())) {
    throw new Error("有效期格式不正确");
  }
}

export async function createQuote(
  service: Service,
  actorId: string,
  demandId: string,
  input: QuoteInput,
) {
  validateQuoteInput(input);
  const proposal = input.proposal.trim();
  const { data, error } = await service.rpc("create_quote_as_actor", {
    target_actor_id: actorId,
    target_amount_cents: input.amountCents,
    target_delivery_days: input.deliveryDays,
    target_demand_id: demandId,
    target_expires_at: input.expiresAt,
    target_proposal: proposal,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function selectQuoteForOrder(
  service: Service,
  actorId: string,
  quoteId: string,
) {
  const { data, error } = await service.rpc("select_quote_for_order_as_actor", {
    target_actor_id: actorId,
    target_quote_id: quoteId,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function listQuotesForCustomerDemand(
  supabase: SupabaseClient,
  demandId: string,
) {
  const { data, error } = await supabase
    .from("quotes")
    .select("id, amount_cents, delivery_days, proposal, status, developer_id")
    .eq("demand_id", demandId)
    .order("amount_cents", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function listDeveloperQuotes(
  supabase: SupabaseClient,
  developerId: string,
) {
  const { data, error } = await supabase
    .from("quotes")
    .select(
      "id, amount_cents, delivery_days, proposal, status, expires_at, demands(title)",
    )
    .eq("developer_id", developerId)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return normalizeDemandTitleJoin(data);
}

export class SupabaseQuoteRepository implements QuoteRepository {
  constructor(private readonly db: Service) {}
  create(actorId: string, demandId: string, input: QuoteInput) {
    return createQuote(this.db, actorId, demandId, input);
  }
  selectForOrder(actorId: string, quoteId: string) {
    return selectQuoteForOrder(this.db, actorId, quoteId);
  }
  listForCustomerDemand(demandId: string) {
    return listQuotesForCustomerDemand(this.db, demandId);
  }
  listDeveloper(developerId: string) {
    return listDeveloperQuotes(this.db, developerId);
  }
}
