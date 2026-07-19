import type { SupabaseClient } from "@supabase/supabase-js";

import {
  parseDemandFilters,
  parseDemandInput,
  type DemandFilters,
  type DemandInput,
} from "@/lib/domain/demands/schema";
import type { Database, Json } from "@/lib/db/types";
import type { DemandRepository, DemandReviewDecision } from "@/lib/domain/demands/repository";

export type { DemandFilters, DemandInput };

function demandPayload(input: ReturnType<typeof parseDemandInput>) {
  return {
    title: input.title,
    description: input.description,
    project_type: input.projectType,
    budget_min_cents: input.budgetMinCents,
    budget_max_cents: input.budgetMaxCents,
    expected_delivery_days: input.expectedDeliveryDays,
    cooperation_mode: input.cooperationMode,
  };
}

function sanitizeSearchKeyword(keyword: string) {
  return keyword
    .replace(/[%,().{}[\]"'\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function createDemandDraft(
  service: SupabaseClient,
  actorId: string,
  input: DemandInput,
) {
  const demand = parseDemandInput(input);
  const { data, error } = await service
    .from("demands")
    .insert({
      ...demandPayload(demand),
      customer_id: actorId,
      status: "draft",
    })
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  if (demand.attachments.length) {
    const { error: attachmentError } = await service
      .from("demand_attachments")
      .insert(
        demand.attachments.map((attachment) => ({
          demand_id: data.id,
          owner_id: actorId,
          storage_path: attachment.storagePath,
          file_name: attachment.fileName,
          content_type: attachment.contentType ?? null,
          size_bytes: attachment.sizeBytes,
        })),
      );

    if (attachmentError) {
      throw new Error(attachmentError.message);
    }
  }

  return data;
}

export async function updateDemandDraft(
  supabase: SupabaseClient,
  demandId: string,
  input: DemandInput,
) {
  const demand = parseDemandInput(input);
  const { data: existing, error: existingError } = await supabase
    .from("demands")
    .select("status")
    .eq("id", demandId)
    .single();

  if (existingError) {
    throw new Error(existingError.message);
  }

  if (existing.status !== "draft") {
    throw new Error("只能修改草稿需求");
  }

  const { data, error } = await supabase
    .from("demands")
    .update(demandPayload(demand))
    .eq("id", demandId)
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function submitDemandForReview(
  service: SupabaseClient,
  actorId: string,
  demandId: string,
) {
  const { data, error } = await service
    .from("demands")
    .update({ status: "pending_review" })
    .eq("id", demandId)
    .eq("customer_id", actorId)
    .eq("status", "draft")
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function publishDemand(supabase: SupabaseClient, demandId: string) {
  const { data, error } = await supabase
    .from("demands")
    .update({ status: "published", published_at: new Date().toISOString() })
    .eq("id", demandId)
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function markDemandMatched(
  supabase: SupabaseClient,
  demandId: string,
) {
  const { data, error } = await supabase
    .from("demands")
    .update({ status: "matched", matched_at: new Date().toISOString() })
    .eq("id", demandId)
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function closeDemand(supabase: SupabaseClient, demandId: string) {
  const { data, error } = await supabase.rpc("close_demand", {
    demand_id: demandId,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function listCustomerDemands(
  supabase: SupabaseClient,
  customerId: string,
) {
  const { data, error } = await supabase
    .from("demands")
    .select("id, title, description, status, created_at")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

export async function getCustomerDemandQuoteContext(
  supabase: SupabaseClient,
  actorId: string,
  demandId: string,
) {
  const { data, error } = await supabase
    .from("demands")
    .select("id, title, status")
    .eq("id", demandId)
    .eq("customer_id", actorId)
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function listPublishedDemands(
  supabase: SupabaseClient,
  input: DemandFilters = {},
) {
  const filters = parseDemandFilters(input);
  let query = supabase
    .from("demands")
    .select(
      "id, title, description, project_type, cooperation_mode, budget_min_cents, budget_max_cents, expected_delivery_days, published_at",
    )
    .eq("status", "published")
    .eq("is_suspended", false)
    .order("published_at", { ascending: false })
    .limit(24);

  if (filters.projectType) {
    query = query.eq("project_type", filters.projectType);
  }

  if (filters.budgetMaxCents) {
    query = query.lte("budget_min_cents", filters.budgetMaxCents);
  }

  if (filters.maxDeliveryDays) {
    query = query.lte("expected_delivery_days", filters.maxDeliveryDays);
  }

  const keyword = filters.keyword ? sanitizeSearchKeyword(filters.keyword) : "";
  if (keyword) {
    query = query.or(
      `title.ilike.%${keyword}%,description.ilike.%${keyword}%`,
    );
  }

  if (filters.publishedWithinDays) {
    const since = new Date();
    since.setDate(since.getDate() - filters.publishedWithinDays);
    query = query.gte("published_at", since.toISOString());
  }

  const { data, error } = await query;

  if (error) {
    throw new Error(error.message);
  }

  return data ?? [];
}

/**
 * Read a single demand for the public marketing detail page. Owns the public
 * visibility rule: only published, non-suspended demands are returned. Returns
 * null when the demand does not exist or is not publicly visible, so the page
 * can render notFound().
 */
export async function getPublishedDemandDetail(
  supabase: SupabaseClient,
  demandId: string,
) {
  const { data, error } = await supabase
    .from("demands")
    .select(
      "title, description, project_type, cooperation_mode, budget_min_cents, budget_max_cents, expected_delivery_days, published_at",
    )
    .eq("id", demandId)
    .eq("status", "published")
    .eq("is_suspended", false)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export class SupabaseDemandRepository implements DemandRepository {
  constructor(private readonly db: SupabaseClient<Database>) {}

  createDraft(actorId: string, input: ReturnType<typeof parseDemandInput>) {
    return createDemandDraft(this.db, actorId, input);
  }
  updateDraft(actorId: string, demandId: string, input: ReturnType<typeof parseDemandInput>) {
    void actorId;
    return updateDemandDraft(this.db, demandId, input);
  }
  submitForReview(actorId: string, demandId: string) {
    return submitDemandForReview(this.db, actorId, demandId);
  }
  publish(demandId: string) { return publishDemand(this.db, demandId); }
  markMatched(demandId: string) { return markDemandMatched(this.db, demandId); }
  close(actorId: string, demandId: string) {
    void actorId;
    return closeDemand(this.db, demandId);
  }
  async getAuthorizedAttachment(
    actorId: string,
    demandId: string,
    storagePath: string,
  ) {
    await requireActiveActor(this.db, actorId);
    const { data, error } = await this.db
      .from("demand_attachments")
      .select("owner_id, storage_path")
      .eq("demand_id", demandId)
      .eq("storage_path", storagePath)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    if (data.owner_id !== actorId) await requireAdmin(this.db, actorId);
    return { storage_path: data.storage_path };
  }
  listCustomer(actorId: string) { return listCustomerDemands(this.db, actorId); }
  getCustomerQuoteContext(actorId: string, demandId: string) {
    return getCustomerDemandQuoteContext(this.db, actorId, demandId);
  }
  listPublished(filters: DemandFilters) { return listPublishedDemands(this.db, filters); }
  getPublishedDetail(demandId: string) {
    return getPublishedDemandDetail(this.db, demandId);
  }
  async listAdmin(adminId: string) {
    await requireAdmin(this.db, adminId);
    const { data, error } = await this.db
      .from("demands")
      .select("id, title, description, status, review_notes, is_suspended, customer_id, created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return data ?? [];
  }
  async reviewAdmin(adminId: string, demandId: string, decision: DemandReviewDecision, note: string) {
    await requireAdmin(this.db, adminId);
    const approve = decision === "approve";
    const { error } = await this.db
      .from("demands")
      .update({
        published_at: approve ? new Date().toISOString() : null,
        review_notes: note,
        status: approve ? "published" : "closed",
      })
      .eq("id", demandId);
    if (error) throw new Error(error.message);
    await audit(this.db, adminId, `demand.${decision}`, "demand", demandId, { note });
  }
  async setAdminSuspended(adminId: string, demandId: string, suspended: boolean, note: string) {
    await requireAdmin(this.db, adminId);
    const { error } = await this.db
      .from("demands")
      .update({ is_suspended: suspended })
      .eq("id", demandId);
    if (error) throw new Error(error.message);
    await audit(this.db, adminId, suspended ? "demand.suspend" : "demand.resume", "demand", demandId, { note });
  }
}

async function requireActiveActor(db: SupabaseClient<Database>, actorId: string) {
  const { data, error } = await db
    .from("profiles")
    .select("id")
    .eq("id", actorId)
    .eq("is_suspended", false)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("demand_actor_unavailable");
}

async function requireAdmin(db: SupabaseClient<Database>, adminId: string) {
  const { data, error } = await db
    .from("user_roles")
    .select("user_id")
    .eq("user_id", adminId)
    .eq("role", "admin")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("demand_admin_forbidden");
}

async function audit(
  db: SupabaseClient<Database>,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Record<string, unknown>,
) {
  const { error } = await db.from("audit_logs").insert({
    action,
    actor_id: actorId,
    entity_id: entityId,
    entity_type: entityType,
    metadata: metadata as Json,
  });
  if (error) throw new Error(error.message);
}
