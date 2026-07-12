import {
  getDeveloperRepository,
  type DeveloperRepository,
} from "@/lib/domain/developers/repository";
import {
  parseDeveloperApplication,
  type DeveloperApplicationInput,
} from "@/lib/domain/developers/schema";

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
