import { redirect } from "next/navigation";

import { requireRequestActor } from "@/lib/auth/actor";
import { createServiceClient } from "@/lib/auth/server";
import type { Json } from "@/lib/db/types";

export async function requireAdmin() {
  const actor = await requireRequestActor();

  if (!actor.roles.includes("admin")) {
    redirect("/workspace/settings");
  }

  return actor;
}

export async function writeAuditLog(input: {
  action: string;
  actorId: string;
  entityId: string;
  entityType: string;
  metadata?: Record<string, unknown>;
}) {
  const service = createServiceClient();
  const { error } = await service.from("audit_logs").insert({
    action: input.action,
    actor_id: input.actorId,
    entity_id: input.entityId,
    entity_type: input.entityType,
    metadata: (input.metadata ?? {}) as Json,
  });

  if (error) {
    throw new Error(error.message);
  }
}
