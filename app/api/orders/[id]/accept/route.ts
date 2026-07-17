import { NextResponse } from "next/server";

import { requireRequestActor } from "@/lib/auth/actor";
import { createServiceClient } from "@/lib/auth/server";
import { acceptOrderDelivery } from "@/lib/domain/orders/service";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const actor = await requireRequestActor();

  try {
    const order = await acceptOrderDelivery(
      createServiceClient(),
      actor.id,
      id,
    );
    return NextResponse.json({ order });
  } catch (error) {
    const message = error instanceof Error ? error.message : "验收失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
