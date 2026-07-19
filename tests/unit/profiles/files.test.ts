import { describe, expect, it, vi } from "vitest";

import { createAvatarDownloadUrl } from "@/lib/domain/profiles/files";
import type { ProfileRepository } from "@/lib/domain/profiles/repository";
import type { StorageProvider } from "@/lib/storage/provider";

function createStorage() {
  return {
    createSignedDownloadUrl: vi.fn().mockResolvedValue({
      bucket: "private-bucket",
      expiresIn: 300,
      headers: {},
      url: "https://signed.example/avatar",
    }),
    createSignedUploadUrl: vi.fn(),
  } as unknown as StorageProvider;
}

describe("avatar signatures", () => {
  it("signs an avatar for the authorized owner", async () => {
    const repository = {
      getAuthorizedAvatar: vi.fn().mockResolvedValue({
        avatar_path: "avatars/user-1/avatar.png",
      }),
    } as unknown as ProfileRepository;
    const storage = createStorage();

    await createAvatarDownloadUrl("user-1", { profileId: "user-1" }, repository, storage);

    expect(storage.createSignedDownloadUrl).toHaveBeenCalledWith({
      kind: "avatar",
      key: "avatars/user-1/avatar.png",
    });
  });

  it("does not sign an absent or unauthorized avatar", async () => {
    const repository = {
      getAuthorizedAvatar: vi.fn().mockResolvedValue(null),
    } as unknown as ProfileRepository;
    const storage = createStorage();

    await expect(
      createAvatarDownloadUrl("stranger-1", { profileId: "user-1" }, repository, storage),
    ).rejects.toThrow("头像不存在或无权访问");
    expect(storage.createSignedDownloadUrl).not.toHaveBeenCalled();
  });
});
