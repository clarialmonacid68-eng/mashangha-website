import { NextResponse } from "next/server";

import { requireRequestActor } from "@/lib/auth/actor";
import { createDemandAttachmentDownloadUrl } from "@/lib/domain/demands/files";
import { createDisputeEvidenceDownloadUrl } from "@/lib/domain/disputes/files";
import { createOrderFileDownloadUrl } from "@/lib/domain/orders/files";
import { createAvatarDownloadUrl } from "@/lib/domain/profiles/files";
import { logError } from "@/lib/observability/logger";
import { parseManagedDownloadRequest } from "@/lib/storage/download-request";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const orderId = searchParams.get("orderId") ?? "";
  const storagePath = searchParams.get("path") ?? "";

  if (!orderId || !storagePath) {
    return NextResponse.json({ error: "缺少参数" }, { status: 400 });
  }

  const actor = await requireRequestActor();

  try {
    const { url } = await createOrderFileDownloadUrl(actor.id, {
      orderId,
      storagePath,
    });
    return NextResponse.redirect(url);
  } catch (error) {
    logError("api.files.download", error, { orderId });
    const message = error instanceof Error ? error.message : "生成下载链接失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const actor = await requireRequestActor();

  try {
    const input = parseManagedDownloadRequest(await request.json());
    const signed = await createManagedDownloadUrl(actor.id, input);
    return NextResponse.json({
      expiresIn: signed.expiresIn,
      headers: signed.headers,
      url: signed.url,
    });
  } catch (error) {
    logError("api.files.download", error, { method: "POST" });
    const message = error instanceof Error ? error.message : "生成下载链接失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

async function createManagedDownloadUrl(
  actorId: string,
  input: ReturnType<typeof parseManagedDownloadRequest>,
) {
  switch (input.kind) {
    case "order_attachment":
      return createOrderFileDownloadUrl(actorId, {
        orderId: input.resourceId,
        storagePath: input.storagePath,
      });
    case "demand_attachment":
      return createDemandAttachmentDownloadUrl(actorId, {
        demandId: input.resourceId,
        storagePath: input.storagePath,
      });
    case "dispute_evidence":
      return createDisputeEvidenceDownloadUrl(actorId, {
        disputeId: input.resourceId,
        storagePath: input.storagePath,
      });
    case "avatar":
      return createAvatarDownloadUrl(actorId, { profileId: input.resourceId });
  }
}
