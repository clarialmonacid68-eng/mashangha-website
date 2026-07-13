import type { Database } from "@/lib/db/types";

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

export function getFinancialRepository(): FinancialRepository {
  throw new Error("financial_repository_not_ready");
}
