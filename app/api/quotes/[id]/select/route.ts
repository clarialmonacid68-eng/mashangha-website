import { NextResponse } from "next/server";

import { requireActorRole, requireRequestActor } from "@/lib/auth/actor";
import { createServiceClient } from "@/lib/auth/server";
import { selectQuoteForOrder } from "@/lib/domain/quotes/service";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  try {
    const actor = requireActorRole(await requireRequestActor(), "customer");
    const order = await selectQuoteForOrder(
      createServiceClient(),
      actor.id,
      id,
    );
    return NextResponse.json({ order });
  } catch (error) {
    const message = error instanceof Error ? error.message : "选择报价失败";
    const status =
      message === "domestic_auth_required"
        ? 401
        : message === "forbidden"
          ? 403
          : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
