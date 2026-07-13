import type { Database } from "@/lib/db/types";
import { createServiceClient } from "@/lib/auth/server";
import { PostgresFinancialRepository } from "@/lib/domain/finance/repositories/postgres";
import { SupabaseFinancialRepository } from "@/lib/domain/finance/repositories/supabase";

type Tables = Database["public"]["Tables"];
type OrderStatus = Database["public"]["Enums"]["order_status"];
type RefundStatus = Database["public"]["Enums"]["refund_status"];

export type CompletedWithoutSettlement = {
  customerId: string;
  developerId: string;
  order: Tables["orders"]["Row"];
};

export type PreparedRefund =
  | {
      amountCents: number;
      customerId: string;
      developerId: string;
      kind: "call_provider";
      platformRefundNo: string;
      providerPaymentId: string;
      refundId: string;
    }
  | {
      customerId: string;
      developerId: string;
      kind: "already_succeeded";
      orderId: string;
      refundId: string;
    };

export type FinalizeRefundOutcome = {
  providerRefundId: string | null;
  succeeded: boolean;
};

export type FinalizeRefundResult = {
  customerId: string;
  developerId: string;
  orderId: string;
  orderStatus: OrderStatus;
  refundId: string;
  refundStatus: RefundStatus;
};

export type FinancialRepository = {
  completeAcceptedWithoutSettlement(
    actorId: string,
    orderId: string,
  ): Promise<CompletedWithoutSettlement>;
  finalizeFullRefund(
    adminId: string,
    refundId: string,
    outcome: FinalizeRefundOutcome,
  ): Promise<FinalizeRefundResult>;
  prepareFullRefund(
    adminId: string,
    orderId: string,
    reason: string,
  ): Promise<PreparedRefund>;
};

let repository: FinancialRepository | null = null;

export function getFinancialRepository(): FinancialRepository {
  if (repository) return repository;
  const backend = process.env.DATA_BACKEND;
  if (!backend) throw new Error("data_backend_required");
  if (backend === "supabase") {
    repository = new SupabaseFinancialRepository(createServiceClient());
    return repository;
  }
  if (backend === "postgres") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("postgres_business_not_ready_for_production");
    }
    repository = new PostgresFinancialRepository();
    return repository;
  }
  throw new Error("data_backend_invalid");
}
