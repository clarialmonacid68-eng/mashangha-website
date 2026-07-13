import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notifications/repository", () => ({
  createServiceInAppNotification: vi.fn(async () => undefined),
}));
vi.mock("@/lib/observability/logger", () => ({
  logBusinessEvent: vi.fn(),
}));

import type { FinancialRepository } from "@/lib/domain/finance/repository";
import { completeAcceptedOrderWithoutPlatformSettlementForCustomer } from "@/lib/domain/orders/completion";
import { executeOrderRefund } from "@/lib/domain/refunds/service";
import type { PaymentProvider } from "@/lib/payments/provider";

function repository(): FinancialRepository {
  return {
    completeAcceptedWithoutSettlement: vi.fn(async () => ({
      customerId: "customer-1",
      developerId: "developer-1",
      order: { id: "order-1", status: "completed" },
    }) as never),
    finalizeFullRefund: vi.fn(async (_adminId, _refundId, outcome) => ({
      customerId: "customer-1",
      developerId: "developer-1",
      orderId: "order-1",
      orderStatus: outcome.succeeded ? "refunded" as const : "refund_review" as const,
      refundId: "refund-1",
      refundStatus: outcome.succeeded ? "succeeded" as const : "failed" as const,
    })),
    prepareFullRefund: vi.fn(async () => ({
      amountCents: 120000,
      customerId: "customer-1",
      developerId: "developer-1",
      kind: "call_provider" as const,
      platformRefundNo: "mock-refund-order-1",
      providerPaymentId: "mock-pay-1",
      refundId: "refund-1",
    })),
  };
}

function provider(status: "failed" | "processing" | "succeeded" = "succeeded") {
  return {
    refund: vi.fn(async () => ({
      amountCents: 120000,
      idempotencyKey: "mock-refund-order-1",
      providerRefundId: "provider-refund-1",
      status,
    })),
    seedPayment: vi.fn(),
  } as unknown as PaymentProvider & {
    refund: ReturnType<typeof vi.fn>;
    seedPayment: ReturnType<typeof vi.fn>;
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("financial services", () => {
  it("delegates no-settlement completion with the explicit customer actor", async () => {
    const repo = repository();

    await completeAcceptedOrderWithoutPlatformSettlementForCustomer(
      "customer-1",
      "order-1",
      repo,
    );

    expect(repo.completeAcceptedWithoutSettlement).toHaveBeenCalledWith(
      "customer-1",
      "order-1",
    );
  });

  it("calls prepare, provider and successful finalization in order", async () => {
    const repo = repository();
    const paymentProvider = provider();

    await expect(executeOrderRefund(paymentProvider as never, {
      adminId: "admin-1",
      orderId: "order-1",
      reason: "  Approved historical refund  ",
    }, repo)).resolves.toEqual({ orderStatus: "refunded", status: "succeeded" });

    expect(repo.prepareFullRefund).toHaveBeenCalledWith(
      "admin-1",
      "order-1",
      "Approved historical refund",
    );
    expect(paymentProvider.seedPayment).toHaveBeenCalledWith({
      amountCents: 120000,
      providerPaymentId: "mock-pay-1",
      status: "succeeded",
    });
    expect(repo.finalizeFullRefund).toHaveBeenCalledWith("admin-1", "refund-1", {
      providerRefundId: "provider-refund-1",
      succeeded: true,
    });
    expect(vi.mocked(repo.prepareFullRefund).mock.invocationCallOrder[0]).toBeLessThan(
      paymentProvider.refund.mock.invocationCallOrder[0]!,
    );
    expect(paymentProvider.refund.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(repo.finalizeFullRefund).mock.invocationCallOrder[0]!,
    );
  });

  it.each(["failed", "processing"] as const)(
    "finalizes non-success provider status %s as failed",
    async (status) => {
      const repo = repository();
      const paymentProvider = provider(status);

      await expect(executeOrderRefund(paymentProvider as never, {
        adminId: "admin-1",
        orderId: "order-1",
        reason: "Approved historical refund",
      }, repo)).resolves.toEqual({ orderStatus: "refund_review", status: "failed" });

      expect(repo.finalizeFullRefund).toHaveBeenCalledWith("admin-1", "refund-1", {
        providerRefundId: "provider-refund-1",
        succeeded: false,
      });
    },
  );

  it("finalizes provider exceptions as failed", async () => {
    const repo = repository();
    const paymentProvider = provider();
    paymentProvider.refund.mockRejectedValueOnce(new Error("provider unavailable"));

    await expect(executeOrderRefund(paymentProvider as never, {
      adminId: "admin-1",
      orderId: "order-1",
      reason: "Approved historical refund",
    }, repo)).resolves.toEqual({ orderStatus: "refund_review", status: "failed" });

    expect(repo.finalizeFullRefund).toHaveBeenCalledWith("admin-1", "refund-1", {
      providerRefundId: null,
      succeeded: false,
    });
  });

  it("skips provider and finalization for an already succeeded refund", async () => {
    const repo = repository();
    vi.mocked(repo.prepareFullRefund).mockResolvedValueOnce({
      customerId: "customer-1",
      developerId: "developer-1",
      kind: "already_succeeded",
      orderId: "order-1",
      refundId: "refund-1",
    });
    const paymentProvider = provider();

    await expect(executeOrderRefund(paymentProvider as never, {
      adminId: "admin-1",
      orderId: "order-1",
      reason: "Approved historical refund",
    }, repo)).resolves.toEqual({ orderStatus: "refunded", status: "succeeded" });

    expect(paymentProvider.refund).not.toHaveBeenCalled();
    expect(repo.finalizeFullRefund).not.toHaveBeenCalled();
  });

  it("rejects blank reasons before preparing a refund", async () => {
    const repo = repository();

    await expect(executeOrderRefund(provider() as never, {
      adminId: "admin-1",
      orderId: "order-1",
      reason: " ",
    }, repo)).rejects.toThrow("退款必须填写原因");
    expect(repo.prepareFullRefund).not.toHaveBeenCalled();
  });
});
