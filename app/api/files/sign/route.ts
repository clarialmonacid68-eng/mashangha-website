import { NextResponse } from "next/server";

import { requireRequestActor } from "@/lib/auth/actor";
import { createServiceClient } from "@/lib/auth/server";
import { createOrderFileUploadRequest } from "@/lib/domain/orders/service";
import { logError } from "@/lib/observability/logger";

export async function POST(request: Request) {
  const actor = await requireRequestActor();
  const service = createServiceClient();

  try {
    const upload = await createOrderFileUploadRequest(
      service,
      actor.id,
      await request.json(),
    );
    return NextResponse.json({ upload });
  } catch (error) {
    logError("api.files.sign", error);
    const message = error instanceof Error ? error.message : "生成文件签名失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
