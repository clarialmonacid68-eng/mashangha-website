import {
  getDeveloperRepository,
  type DeveloperRepository,
  type DeveloperReviewDecision,
} from "@/lib/domain/developers/repository";
import {
  parseDeveloperApplication,
  type DeveloperApplicationInput,
} from "@/lib/domain/developers/schema";
import { logBusinessEvent } from "@/lib/observability/logger";

export type { DeveloperApplicationInput };
export type {
  DeveloperOwnProfile,
  PublicDeveloperDetail,
  PublicDeveloperListItem,
} from "@/lib/domain/developers/repository";

export function getDeveloperOwnProfile(
  userId: string,
  repository: DeveloperRepository = getDeveloperRepository(),
) {
  return repository.getOwnProfile(userId);
}

export function listPublicDevelopers(
  repository: DeveloperRepository = getDeveloperRepository(),
) {
  return repository.listPublic();
}

export function getPublicDeveloperDetail(
  userId: string,
  repository: DeveloperRepository = getDeveloperRepository(),
) {
  return repository.getPublicDetail(userId);
}

export function applyForDeveloperRole(
  actorId: string,
  repository: DeveloperRepository = getDeveloperRepository(),
) {
  return repository.applyForRole(actorId);
}

export async function submitDeveloperApplication(
  actorId: string,
  input: DeveloperApplicationInput,
  repository: DeveloperRepository = getDeveloperRepository(),
) {
  return repository.submitApplication(actorId, parseDeveloperApplication(input));
}

export function listAdminDevelopers(
  adminId: string,
  repository: DeveloperRepository = getDeveloperRepository(),
) {
  return repository.listAdmin(adminId);
}

export type DeveloperModerationResult =
  | { entityId: string; ok: true }
  | { ok: false; reason: "missing_note" };

export async function reviewDeveloperProfile(
  input: {
    adminId: string;
    decision: string;
    developerId: string;
    note: string;
  },
  repository: DeveloperRepository = getDeveloperRepository(),
): Promise<DeveloperModerationResult> {
  const note = input.note.trim();
  if (
    !input.developerId ||
    !note ||
    (input.decision !== "approve" && input.decision !== "reject")
  ) {
    return { ok: false, reason: "missing_note" };
  }
  await repository.reviewAdmin(
    input.adminId,
    input.developerId,
    input.decision as DeveloperReviewDecision,
    note,
  );
  logBusinessEvent(
    input.decision === "approve"
      ? "developer.approved"
      : "developer.rejected",
    { developerId: input.developerId },
  );
  return { entityId: input.developerId, ok: true };
}
