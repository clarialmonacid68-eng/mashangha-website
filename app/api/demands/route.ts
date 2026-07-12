import { NextResponse } from "next/server";

import { requireActorRole, requireRequestActor } from "@/lib/auth/actor";
import {
  createDemandDraft,
  submitDemandForReview,
} from "@/lib/domain/demands/service";
import { logError } from "@/lib/observability/logger";

export async function POST(request: Request) {
  try {
    const actor = requireActorRole(await requireRequestActor(), "customer");
    const payload = await request.json();
    const demand = await createDemandDraft(actor.id, payload);

    if (payload.submitForReview) {
      return NextResponse.json({
        demand: await submitDemandForReview(actor.id, demand.id),
      });
    }

    return NextResponse.json({ demand });
  } catch (error) {
    logError("api.demands.create", error);
    const message = error instanceof Error ? error.message : "保存需求失败";

    const status =
      message === "domestic_auth_required"
        ? 401
        : message === "forbidden"
          ? 403
          : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
