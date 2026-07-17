import { NextResponse } from "next/server";

import { requireRequestActor } from "@/lib/auth/actor";
import { createServiceClient } from "@/lib/auth/server";
import { createOrderMessage } from "@/lib/domain/orders/service";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const actor = await requireRequestActor();

  try {
    const message = await createOrderMessage(
      createServiceClient(),
      actor.id,
      id,
      await request.json(),
    );
    return NextResponse.json({ message });
  } catch (error) {
    const message = error instanceof Error ? error.message : "发送留言失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
