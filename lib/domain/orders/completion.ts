import {
  getFinancialRepository,
  type FinancialRepository,
} from "@/lib/domain/finance/repository";
import { createServiceInAppNotification } from "@/lib/notifications/repository";
import { logBusinessEvent } from "@/lib/observability/logger";

export async function completeAcceptedOrderWithoutPlatformSettlementForCustomer(
  actorId: string,
  orderId: string,
  repository: FinancialRepository = getFinancialRepository(),
) {
  const result = await repository.completeAcceptedWithoutSettlement(actorId, orderId);
  await createServiceInAppNotification({
    actorId,
    eventKey: `order:${orderId}:completed_without_settlement`,
    metadata: { orderId },
    recipientId: result.developerId,
    title: "订单已确认完成",
    type: "profit_share_updated",
  });
  await createServiceInAppNotification({
    actorId,
    eventKey: `order:${orderId}:customer_completed_without_settlement`,
    metadata: { orderId },
    recipientId: result.customerId,
    title: "订单已完成",
    type: "profit_share_updated",
  });
  logBusinessEvent("order.completed_without_platform_settlement", { orderId });
  return result.order;
}
