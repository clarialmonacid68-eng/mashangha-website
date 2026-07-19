import {
  getOrderRepository,
  type OrderRepository,
} from "@/lib/domain/orders/repository";
import {
  createOrderStoragePath,
  type OrderFileInput,
} from "@/lib/storage/policy";
import {
  getStorageProvider,
  type StorageProvider,
} from "@/lib/storage/provider";

export type CreateOrderFileUploadInput = OrderFileInput;

export async function createOrderFileUploadRequest(
  actorId: string,
  input: CreateOrderFileUploadInput,
  repository: OrderRepository = getOrderRepository(),
  storage: StorageProvider = getStorageProvider(),
) {
  const order = await repository.getParticipantOrder(actorId, input.orderId);

  if (!order) {
    throw new Error("无权访问该订单");
  }

  if (order.is_frozen) {
    throw new Error("订单已被运营冻结，暂不能操作");
  }

  const storagePath = createOrderStoragePath(input);
  const signed = await storage.createSignedUploadUrl({
    contentType: input.contentType,
    kind: "order_attachment",
    key: storagePath,
  });

  return {
    ...signed,
    storagePath,
  };
}

export async function createOrderFileDownloadUrl(
  actorId: string,
  input: { orderId: string; storagePath: string },
  repository: OrderRepository = getOrderRepository(),
  storage: StorageProvider = getStorageProvider(),
) {
  const attachments = await repository.listAttachments(actorId, input.orderId);
  const attachment = attachments.find(
    (item) => item.storage_path === input.storagePath,
  );

  if (!attachment) {
    throw new Error("附件不存在或无权访问");
  }

  return storage.createSignedDownloadUrl({
    kind: "order_attachment",
    key: attachment.storage_path,
  });
}
