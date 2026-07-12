import { createServiceInAppNotification } from "@/lib/notifications/repository";
import { getOrderRepository, type OrderDeliveryInput, type OrderMessageInput, type OrderRepository, type OrderReviewInput } from "@/lib/domain/orders/repository";

export type SubmitOrderDeliveryInput = OrderDeliveryInput;

export async function createOrderMessage(actorId: string, orderId: string, input: OrderMessageInput, repository: OrderRepository = getOrderRepository()) {
  const body = input.body.trim();
  if (!body) throw new Error("留言内容不能为空");
  const result = await repository.createMessage(actorId, orderId, { ...input, body });
  await createServiceInAppNotification({ actorId, body, eventKey: `message:${result.message.id}`, metadata: { messageId: result.message.id, orderId }, recipientId: result.recipientId, title: "订单有新留言", type: "message_created" });
  return result.message;
}

export async function submitOrderDelivery(actorId: string, orderId: string, input: OrderDeliveryInput, repository: OrderRepository = getOrderRepository()) {
  const notes = input.notes.trim();
  if (notes.length < 5) throw new Error("交付说明至少 5 个字符");
  if (!input.deliveryUrl?.trim() && !input.attachments?.length) throw new Error("正式交付必须包含附件或交付链接");
  const result = await repository.submitDelivery(actorId, orderId, { ...input, deliveryUrl: input.deliveryUrl?.trim() || null, notes });
  await createServiceInAppNotification({ actorId, body: notes, eventKey: `delivery:${result.delivery.id}:submitted`, metadata: { deliveryId: result.delivery.id, orderId }, recipientId: result.customerId, title: "订单已提交正式交付", type: "delivery_submitted" });
  return result.delivery;
}

export async function acceptOrderDelivery(actorId: string, orderId: string, repository: OrderRepository = getOrderRepository()) {
  const order = await repository.acceptDelivery(actorId, orderId);
  await createServiceInAppNotification({ actorId, eventKey: `delivery:${orderId}:accepted`, metadata: { orderId }, recipientId: order.developer_id, title: "客户已验收交付", type: "delivery_accepted" });
  return order;
}

export function rejectOrderDelivery(actorId: string, orderId: string, reason: string, repository: OrderRepository = getOrderRepository()) {
  const normalized = reason.trim();
  if (normalized.length < 5) throw new Error("拒绝验收必须提交理由");
  return repository.rejectDelivery(actorId, orderId, normalized);
}

export function createOrderReview(actorId: string, orderId: string, input: OrderReviewInput, repository: OrderRepository = getOrderRepository()) {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) throw new Error("评分必须在 1 到 5 之间");
  return repository.createReview(actorId, orderId, { ...input, body: input.body?.trim() || null, isPublic: input.isPublic ?? true });
}
