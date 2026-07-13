import { redirect } from "next/navigation";

import { requireRequestActor } from "@/lib/auth/actor";
import {
  getAdminRepository,
  type AdminRepository,
} from "@/lib/domain/admin/repository";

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
}, repository: AdminRepository = getAdminRepository()) {
  await repository.writeAudit(input.actorId, {
    action: input.action,
    entityId: input.entityId,
    entityType: input.entityType,
    metadata: input.metadata,
  });
}
