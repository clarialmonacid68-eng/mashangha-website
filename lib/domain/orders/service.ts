import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/db/types";
import { createServiceInAppNotification } from "@/lib/notifications/repository";
import { logBusinessEvent } from "@/lib/observability/logger";
import {
  ORDER_FILES_BUCKET,
  createOrderStoragePath,
} from "@/lib/storage/policy";
import { getStorageProvider } from "@/lib/storage/provider";
import type { SupabaseStorageService } from "@/lib/storage/supabase-provider";
import type { StorageProvider } from "@/lib/storage/types";

type AttachmentInput = {
  contentType?: string | null;
  fileName: string;
  sizeBytes: number;
  storagePath: string;
};

export type CreateOrderMessageInput = {
  attachments?: AttachmentInput[];
  body: string;
};

export type CreateOrderFileUploadInput = {
  contentType?: string | null;
  fileName: string;
  orderId: string;
  sizeBytes: number;
};

export type SubmitOrderDeliveryInput = {
  attachments?: AttachmentInput[];
  deliveryUrl?: string | null;
  notes: string;
};

export type CreateOrderReviewInput = {
  body?: string | null;
  isPublic?: boolean;
  rating: number;
};

type OrderRow = Database["public"]["Tables"]["orders"]["Row"];

function resolveStorageProvider(
  service: SupabaseClient<Database>,
  provider?: StorageProvider,
) {
  return (
    provider ??
    getStorageProvider({
      supabase: service as unknown as SupabaseStorageService,
    })
  );
}

async function assertCanAccessOrder(
  service: SupabaseClient,
  actorId: string,
  orderId: string,
) {
  const { data, error } = await service
    .from("orders")
    .select("customer_id, developer_id")
    .eq("id", orderId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  if (
    !data ||
    (data.customer_id !== actorId && data.developer_id !== actorId)
  ) {
    throw new Error("无权访问该订单");
  }
}

async function assertOrderNotFrozen(supabase: SupabaseClient, orderId: string) {
  const { data, error } = await supabase
    .from("orders")
    .select("is_frozen")
    .eq("id", orderId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  if (data?.is_frozen) {
    throw new Error("订单已被运营冻结，暂不能操作");
  }
}

function normalizeAttachments(attachments: AttachmentInput[] = []) {
  return attachments.map((attachment) => ({
    content_type: attachment.contentType ?? null,
    file_name: attachment.fileName.trim(),
    size_bytes: attachment.sizeBytes,
    storage_path: attachment.storagePath,
  }));
}

export async function createOrderFileUploadRequest(
  service: SupabaseClient<Database>,
  actorId: string,
  input: CreateOrderFileUploadInput,
  provider?: StorageProvider,
) {
  await assertCanAccessOrder(service, actorId, input.orderId);
  await assertOrderNotFrozen(service, input.orderId);
  const storagePath = createOrderStoragePath(input);

  return resolveStorageProvider(service, provider).createSignedUploadRequest({
    bucket: ORDER_FILES_BUCKET,
    contentType: input.contentType,
    expiresIn: 600,
    key: storagePath,
  });
}

export async function createOrderFileDownloadUrl(
  service: SupabaseClient<Database>,
  actorId: string,
  input: { orderId: string; storagePath: string },
  provider?: StorageProvider,
) {
  await assertCanAccessOrder(service, actorId, input.orderId);

  // Confirm the path actually belongs to this order before signing it.
  const { data: attachment, error: attachmentError } = await service
    .from("order_attachments")
    .select("id")
    .eq("order_id", input.orderId)
    .eq("storage_path", input.storagePath)
    .maybeSingle();

  if (attachmentError) {
    throw new Error(attachmentError.message);
  }

  if (!attachment) {
    throw new Error("附件不存在或无权访问");
  }

  const signedUrl = await resolveStorageProvider(
    service,
    provider,
  ).createSignedDownloadUrl({
    bucket: ORDER_FILES_BUCKET,
    expiresIn: 300,
    key: input.storagePath,
  });

  return { expiresIn: 300, signedUrl };
}

export async function createOrderMessage(
  service: SupabaseClient,
  actorId: string,
  orderId: string,
  input: CreateOrderMessageInput,
) {
  await assertCanAccessOrder(service, actorId, orderId);
  await assertOrderNotFrozen(service, orderId);
  const body = input.body.trim();

  if (!body) {
    throw new Error("留言内容不能为空");
  }

  const { data: message, error } = await service
    .from("order_messages")
    .insert({
      body,
      order_id: orderId,
      sender_id: actorId,
    })
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  const attachments = normalizeAttachments(input.attachments);
  if (attachments.length) {
    const { error: attachmentError } = await service
      .from("order_attachments")
      .insert(
        attachments.map((attachment) => ({
          ...attachment,
          message_id: message.id,
          order_id: orderId,
          uploader_id: actorId,
        })),
      );

    if (attachmentError) {
      throw new Error(attachmentError.message);
    }
  }

  const { data: order } = await service
    .from("orders")
    .select("customer_id, developer_id")
    .eq("id", orderId)
    .single();
  const recipientId =
    order?.customer_id === actorId ? order.developer_id : order?.customer_id;

  if (recipientId) {
    await createServiceInAppNotification({
      actorId,
      body,
      eventKey: `message:${message.id}`,
      metadata: { messageId: message.id, orderId },
      recipientId,
      title: "订单有新留言",
      type: "message_created",
    });
  }

  return message;
}

export async function submitOrderDelivery(
  service: SupabaseClient<Database>,
  actorId: string,
  orderId: string,
  input: SubmitOrderDeliveryInput,
) {
  if (!input.deliveryUrl && !input.attachments?.length) {
    throw new Error("正式交付必须包含附件或交付链接");
  }

  const { data, error } = await service.rpc("submit_order_delivery_as_actor", {
    delivery_notes: input.notes,
    delivery_url: input.deliveryUrl ?? undefined,
    target_actor_id: actorId,
    target_order_id: orderId,
  });

  if (error) {
    throw new Error(error.message);
  }

  const delivery = data;
  const attachments = normalizeAttachments(input.attachments);
  if (attachments.length) {
    const { error: attachmentError } = await service
      .from("order_attachments")
      .insert(
        attachments.map((attachment) => ({
          ...attachment,
          message_id: null,
          order_id: orderId,
          uploader_id: actorId,
        })),
      );

    if (attachmentError) {
      throw new Error(attachmentError.message);
    }
  }

  const { data: order } = await service
    .from("orders")
    .select("customer_id")
    .eq("id", orderId)
    .single();

  if (order?.customer_id) {
    await createServiceInAppNotification({
      actorId,
      body: input.notes,
      eventKey: `delivery:${delivery.id}:submitted`,
      metadata: { deliveryId: delivery.id, orderId },
      recipientId: order.customer_id,
      title: "订单已提交正式交付",
      type: "delivery_submitted",
    });
  }

  return delivery;
}

export async function acceptOrderDelivery(
  service: SupabaseClient<Database>,
  actorId: string,
  orderId: string,
) {
  const { data, error } = await service.rpc("accept_order_delivery_as_actor", {
    target_actor_id: actorId,
    target_order_id: orderId,
  });

  if (error) {
    throw new Error(error.message);
  }

  if (data?.developer_id && data?.customer_id) {
    await createServiceInAppNotification({
      actorId: data.customer_id,
      eventKey: `delivery:${orderId}:accepted`,
      metadata: { orderId },
      recipientId: data.developer_id,
      title: "客户已验收交付",
      type: "delivery_accepted",
    });
  }

  return data;
}

export async function completeAcceptedOrderWithMockSettlement(
  supabase: SupabaseClient,
  orderId: string,
) {
  await assertOrderNotFrozen(supabase, orderId);
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id, amount_cents, commission_bps, status")
    .eq("id", orderId)
    .single();

  if (orderError) {
    throw new Error(orderError.message);
  }

  if (order.status !== "accepted") {
    throw new Error("只有已验收订单可以模拟结算");
  }

  const { data: payment, error: paymentError } = await supabase
    .from("payments")
    .select("id, status")
    .eq("order_id", orderId)
    .eq("status", "succeeded")
    .order("created_at", { ascending: false })
    .limit(1)
    .single();

  if (paymentError || !payment) {
    throw new Error(paymentError?.message ?? "缺少成功支付记录");
  }

  const commissionAmount = Math.round(
    (order.amount_cents * order.commission_bps) / 10_000,
  );
  const developerAmount = order.amount_cents - commissionAmount;

  const { error: shareError } = await supabase.from("profit_shares").upsert({
    commission_amount_cents: commissionAmount,
    developer_amount_cents: developerAmount,
    order_id: orderId,
    payment_id: payment.id,
    platform_share_no: `mock-share-${orderId}`,
    status: "succeeded",
  });

  if (shareError) {
    throw new Error(shareError.message);
  }

  const completedAt = new Date().toISOString();
  const { data: completed, error: updateError } = await supabase
    .from("orders")
    .update({ completed_at: completedAt, status: "completed" })
    .eq("id", orderId)
    .eq("status", "accepted")
    .select()
    .single();

  if (updateError) {
    throw new Error(updateError.message);
  }

  await supabase.from("order_status_history").insert({
    from_status: "accepted",
    order_id: orderId,
    reason: "mock settlement completed",
    to_status: "completed",
  });

  if (completed.developer_id) {
    await createServiceInAppNotification({
      eventKey: `settlement:${orderId}:completed`,
      metadata: {
        commissionAmountCents: commissionAmount,
        developerAmountCents: developerAmount,
        orderId,
      },
      recipientId: completed.developer_id,
      title: "模拟结算已完成",
      type: "profit_share_updated",
    });
  }

  if (completed.customer_id) {
    await createServiceInAppNotification({
      eventKey: `settlement:${orderId}:customer_completed`,
      metadata: { orderId },
      recipientId: completed.customer_id,
      title: "订单已完成",
      type: "profit_share_updated",
    });
  }

  logBusinessEvent("order.completed", { orderId });

  return completed as OrderRow;
}

export async function completeAcceptedOrderWithMockSettlementForCustomer(
  service: SupabaseClient<Database>,
  actorId: string,
  orderId: string,
) {
  const { data: order, error: orderError } = await service
    .from("orders")
    .select("customer_id")
    .eq("id", orderId)
    .single();

  if (orderError) {
    throw new Error(orderError.message);
  }

  if (order.customer_id !== actorId) {
    throw new Error("只有订单客户可以完成模拟结算");
  }

  return completeAcceptedOrderWithMockSettlement(service, orderId);
}

export async function completeAcceptedOrderWithoutPlatformSettlement(
  supabase: SupabaseClient,
  orderId: string,
) {
  await assertOrderNotFrozen(supabase, orderId);
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id, customer_id, developer_id, status")
    .eq("id", orderId)
    .single();

  if (orderError) {
    throw new Error(orderError.message);
  }

  if (order.status !== "accepted") {
    throw new Error("只有已验收订单可以确认完成");
  }

  const completedAt = new Date().toISOString();
  const { data: completed, error: updateError } = await supabase
    .from("orders")
    .update({ completed_at: completedAt, status: "completed" })
    .eq("id", orderId)
    .eq("status", "accepted")
    .select()
    .single();

  if (updateError) {
    throw new Error(updateError.message);
  }

  await supabase.from("order_status_history").insert({
    from_status: "accepted",
    order_id: orderId,
    reason: "completed without platform settlement",
    to_status: "completed",
  });

  if (order.developer_id) {
    await createServiceInAppNotification({
      eventKey: `order:${orderId}:completed_without_settlement`,
      metadata: { orderId },
      recipientId: order.developer_id,
      title: "订单已确认完成",
      type: "profit_share_updated",
    });
  }

  if (order.customer_id) {
    await createServiceInAppNotification({
      eventKey: `order:${orderId}:customer_completed_without_settlement`,
      metadata: { orderId },
      recipientId: order.customer_id,
      title: "订单已完成",
      type: "profit_share_updated",
    });
  }

  logBusinessEvent("order.completed_without_platform_settlement", { orderId });

  return completed as OrderRow;
}

export async function completeAcceptedOrderWithoutPlatformSettlementForCustomer(
  service: SupabaseClient<Database>,
  actorId: string,
  orderId: string,
) {
  const { data: completed, error } = await service.rpc(
    "complete_accepted_order_without_settlement_as_actor",
    {
      target_actor_id: actorId,
      target_order_id: orderId,
    },
  );

  if (error) {
    throw new Error(error.message);
  }

  await createServiceInAppNotification({
    actorId,
    eventKey: `order:${orderId}:completed_without_settlement`,
    metadata: { orderId },
    recipientId: completed.developer_id,
    title: "订单已确认完成",
    type: "profit_share_updated",
  });
  await createServiceInAppNotification({
    actorId,
    eventKey: `order:${orderId}:customer_completed_without_settlement`,
    metadata: { orderId },
    recipientId: completed.customer_id,
    title: "订单已完成",
    type: "profit_share_updated",
  });

  logBusinessEvent("order.completed_without_platform_settlement", { orderId });

  return completed;
}

export async function rejectOrderDelivery(
  service: SupabaseClient<Database>,
  actorId: string,
  orderId: string,
  reason: string,
) {
  const { data, error } = await service.rpc("reject_order_delivery_as_actor", {
    rejection_reason: reason,
    target_actor_id: actorId,
    target_order_id: orderId,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function createOrderReview(
  service: SupabaseClient<Database>,
  actorId: string,
  orderId: string,
  input: CreateOrderReviewInput,
) {
  const { data, error } = await service.rpc("create_order_review_as_actor", {
    public_review: input.isPublic ?? true,
    rating_value: input.rating,
    review_body: input.body ?? undefined,
    target_actor_id: actorId,
    target_order_id: orderId,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data;
}
