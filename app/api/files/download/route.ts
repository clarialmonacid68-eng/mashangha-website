import { NextResponse } from "next/server";

import { requireRequestActor } from "@/lib/auth/actor";
import { createOrderFileDownloadUrl } from "@/lib/domain/orders/files";
import { logError } from "@/lib/observability/logger";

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
