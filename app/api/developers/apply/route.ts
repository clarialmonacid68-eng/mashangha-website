import { NextResponse } from "next/server";

import { requireRequestActor } from "@/lib/auth/actor";
import { createServiceClient } from "@/lib/auth/server";
import { submitDeveloperApplication } from "@/lib/domain/developers/service";

export async function POST(request: Request) {
  try {
    const actor = await requireRequestActor();
    const profile = await submitDeveloperApplication(
      createServiceClient(),
      actor.id,
      await request.json(),
    );

    return NextResponse.json({ profile });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "提交开发者认证失败";

    return NextResponse.json(
      { error: message },
      { status: message === "domestic_auth_required" ? 401 : 400 },
    );
  }
}
