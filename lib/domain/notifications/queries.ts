import { createNotificationRepository } from "@/lib/notifications/repository";
import type { NotificationRepository } from "@/lib/notifications/types";

export function listWorkspaceNotifications(
  actorId: string,
  repository: NotificationRepository = createNotificationRepository(),
) {
  return repository.listForRecipient(actorId, 50);
}
