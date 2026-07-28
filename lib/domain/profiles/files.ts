import {
  getProfileRepository,
  type ProfileRepository,
} from "@/lib/domain/profiles/repository";
import {
  getStorageProvider,
  type StorageProvider,
} from "@/lib/storage/provider";

export async function createAvatarDownloadUrl(
  actorId: string,
  input: { profileId: string },
  repository: ProfileRepository = getProfileRepository(),
  storage: StorageProvider = getStorageProvider(),
) {
  const profile = await repository.getAuthorizedAvatar(actorId, input.profileId);
  if (!profile?.avatar_path) {
    throw new Error("头像不存在或无权访问");
  }

  return storage.createSignedDownloadUrl({
    kind: "avatar",
    key: profile.avatar_path,
  });
}
