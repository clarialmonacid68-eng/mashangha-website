import { NextResponse } from "next/server";

import { requireActorRole, requireRequestActor } from "@/lib/auth/actor";
import { createServiceClient } from "@/lib/auth/server";
import { createQuote } from "@/lib/domain/quotes/service";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  try {
    const actor = requireActorRole(await requireRequestActor(), "developer");
    const quote = await createQuote(
      createServiceClient(),
      actor.id,
      id,
      await request.json(),
    );
    return NextResponse.json({ quote });
  } catch (error) {
    const message = error instanceof Error ? error.message : "提交报价失败";
    const status =
      message === "domestic_auth_required"
        ? 401
        : message === "forbidden"
          ? 403
          : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
