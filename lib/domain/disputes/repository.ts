import { createServiceClient } from "@/lib/auth/server";
import type { Database } from "@/lib/db/types";
import { PostgresDisputeRepository } from "@/lib/domain/disputes/repositories/postgres";
import { SupabaseDisputeRepository } from "@/lib/domain/disputes/repositories/supabase";

type Tables = Database["public"]["Tables"];

export type DisputeDecision = "continue" | "accept" | "refund";
export type OpenOrderDisputeInput = {
  reason: string;
  requestedResolution: DisputeDecision;
};
export type DisputeRow = Tables["disputes"]["Row"];
export type DisputeDetail = Pick<
  DisputeRow,
  | "id"
  | "order_id"
  | "opened_by"
  | "reason"
  | "requested_resolution"
  | "status"
  | "resolution_notes"
  | "created_at"
>;
export type AdminDispute = DisputeDetail;
export type DisputeEvidence = Pick<
  Tables["dispute_evidence"]["Row"],
  "id" | "storage_path" | "description" | "submitted_by" | "created_at"
>;
export type ResolvedDispute = {
  customerId: string;
  developerId: string;
  dispute: DisputeRow;
  order: Tables["orders"]["Row"];
};

export type DisputeRepository = {
  getParticipantDetail(actorId: string, disputeId: string): Promise<DisputeDetail | null>;
  listAdminDisputes(adminId: string): Promise<AdminDispute[]>;
  listParticipantEvidence(actorId: string, disputeId: string): Promise<DisputeEvidence[]>;
  open(actorId: string, orderId: string, input: OpenOrderDisputeInput): Promise<DisputeRow>;
  resolve(
    adminId: string,
    disputeId: string,
    decision: DisputeDecision,
    notes: string,
  ): Promise<ResolvedDispute>;
};

let repository: DisputeRepository | null = null;

export function getDisputeRepository(): DisputeRepository {
  if (repository) return repository;
  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");
  if (backend === "supabase") {
    repository = new SupabaseDisputeRepository(createServiceClient());
    return repository;
  }
  if (backend === "postgres") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("postgres_business_not_ready_for_production");
    }
    repository = new PostgresDisputeRepository();
    return repository;
  }
  throw new Error("data_backend_invalid");
}
