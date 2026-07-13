import { getOrderRepository, type OrderRepository } from "@/lib/domain/orders/repository";

export function listParticipantOrders(actorId: string, repository: OrderRepository = getOrderRepository()) { return repository.listParticipantOrders(actorId); }
export function getOrderForParticipant(actorId: string, orderId: string, repository: OrderRepository = getOrderRepository()) { return repository.getParticipantOrder(actorId, orderId); }
export function getOrderPaymentSummaryForCustomer(orderId: string, customerId: string, repository: OrderRepository = getOrderRepository()) { return repository.getPaymentSummary(customerId, orderId); }
export function listOrderMessages(actorId: string, orderId: string, repository: OrderRepository = getOrderRepository()) { return repository.listMessages(actorId, orderId); }
export function listOrderAttachments(actorId: string, orderId: string, repository: OrderRepository = getOrderRepository()) { return repository.listAttachments(actorId, orderId); }
export function listOrderDeliveries(actorId: string, orderId: string, repository: OrderRepository = getOrderRepository()) { return repository.listDeliveries(actorId, orderId); }
export function getOrderReviewByAuthor(actorId: string, orderId: string, repository: OrderRepository = getOrderRepository()) { return repository.getReviewByAuthor(actorId, orderId); }
export function listAdminOrders(adminId: string, repository: OrderRepository = getOrderRepository()) { return repository.listAdmin(adminId); }
