import {
  getFinancialRepository,
  type FinancialRepository,
} from "@/lib/domain/finance/repository";
import { createServiceInAppNotification } from "@/lib/notifications/repository";
import { logBusinessEvent } from "@/lib/observability/logger";
import type { PaymentProvider } from "@/lib/payments/provider";
import type { PaymentSnapshot } from "@/lib/payments/types";

type SeedableProvider = PaymentProvider & {
  seedPayment?: (snapshot: PaymentSnapshot) => void;
};

export type ExecuteRefundResult = {
  orderStatus: "refunded" | "refund_review";
  status: "succeeded" | "failed";
};

export async function executeOrderRefund(
  provider: SeedableProvider,
  input: { adminId: string; orderId: string; reason: string },
  repository: FinancialRepository = getFinancialRepository(),
): Promise<ExecuteRefundResult> {
  const reason = input.reason.trim();
  if (!reason) throw new Error("退款必须填写原因");

  const prepared = await repository.prepareFullRefund(
    input.adminId,
    input.orderId,
    reason,
  );
  if (prepared.kind === "already_succeeded") {
    return { orderStatus: "refunded", status: "succeeded" };
  }

  provider.seedPayment?.({
    amountCents: prepared.amountCents,
    providerPaymentId: prepared.providerPaymentId,
    status: "succeeded",
  });

  let providerRefundId: string | null = null;
  let succeeded = false;
  try {
    const result = await provider.refund({
      amountCents: prepared.amountCents,
      idempotencyKey: prepared.platformRefundNo,
      paymentProviderId: prepared.providerPaymentId,
      reason,
    });
    providerRefundId = result.providerRefundId;
    succeeded = result.status === "succeeded";
  } catch {
    succeeded = false;
  }

  const finalized = await repository.finalizeFullRefund(
    input.adminId,
    prepared.refundId,
    { providerRefundId, succeeded },
  );

  if (finalized.refundStatus === "succeeded") {
    for (const recipientId of [finalized.customerId, finalized.developerId]) {
      await createServiceInAppNotification({
        actorId: input.adminId,
        body: reason,
        eventKey: `refund:${finalized.orderId}:succeeded`,
        metadata: { orderId: finalized.orderId },
        recipientId,
        title: "订单退款已完成",
        type: "refund_updated",
      });
    }
    logBusinessEvent("refund.succeeded", {
      amountCents: prepared.amountCents,
      orderId: finalized.orderId,
    });
    return { orderStatus: "refunded", status: "succeeded" };
  }

  logBusinessEvent("refund.failed", { orderId: finalized.orderId });
  return { orderStatus: "refund_review", status: "failed" };
}
