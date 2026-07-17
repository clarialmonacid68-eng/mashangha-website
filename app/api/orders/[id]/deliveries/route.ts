import { NextResponse } from "next/server";

import { requireRequestActor } from "@/lib/auth/actor";
import { createServiceClient } from "@/lib/auth/server";
import { submitOrderDelivery } from "@/lib/domain/orders/service";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const actor = await requireRequestActor();

  try {
    const delivery = await submitOrderDelivery(
      createServiceClient(),
      actor.id,
      id,
      await request.json(),
    );
    return NextResponse.json({ delivery });
  } catch (error) {
    const message = error instanceof Error ? error.message : "提交交付失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
