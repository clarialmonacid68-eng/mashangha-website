import { NextResponse } from "next/server";

import { requireRequestActor } from "@/lib/auth/actor";
import { submitOrderDelivery } from "@/lib/domain/orders/collaboration";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const actor = await requireRequestActor();

  try {
    const delivery = await submitOrderDelivery(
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
