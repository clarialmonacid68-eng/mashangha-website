import { NextResponse } from "next/server";

import { requireRequestActor } from "@/lib/auth/actor";
import { createServiceClient } from "@/lib/auth/server";
import { openOrderDispute } from "@/lib/domain/disputes/service";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const actor = await requireRequestActor();

  try {
    const dispute = await openOrderDispute(
      createServiceClient(),
      actor.id,
      id,
      await request.json(),
    );
    return NextResponse.json({ dispute });
  } catch (error) {
    const message = error instanceof Error ? error.message : "发起仲裁失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
