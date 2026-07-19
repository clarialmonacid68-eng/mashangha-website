import { describe, expect, it, vi } from "vitest";

import { createDemandAttachmentDownloadUrl } from "@/lib/domain/demands/files";
import type { DemandAttachmentAccessRepository } from "@/lib/domain/demands/files";
import type { StorageProvider } from "@/lib/storage/provider";

function createStorage() {
  return {
    createSignedDownloadUrl: vi.fn().mockResolvedValue({
      bucket: "private-bucket",
      expiresIn: 300,
      headers: {},
      url: "https://signed.example/demand",
    }),
    createSignedUploadUrl: vi.fn(),
  } as unknown as StorageProvider;
}

describe("demand attachment signatures", () => {
  it("signs only the attachment authorized by the repository", async () => {
    const repository = {
      getAuthorizedAttachment: vi.fn().mockResolvedValue({
        storage_path: "demands/demand-1/brief.pdf",
      }),
    } as DemandAttachmentAccessRepository;
    const storage = createStorage();

    await expect(
      createDemandAttachmentDownloadUrl(
        "customer-1",
        { demandId: "demand-1", storagePath: "demands/demand-1/brief.pdf" },
        repository,
        storage,
      ),
    ).resolves.toMatchObject({ url: "https://signed.example/demand" });
    expect(storage.createSignedDownloadUrl).toHaveBeenCalledWith({
      kind: "demand_attachment",
      key: "demands/demand-1/brief.pdf",
    });
  });

  it("does not sign when the attachment is not authorized", async () => {
    const repository = {
      getAuthorizedAttachment: vi.fn().mockResolvedValue(null),
    } as DemandAttachmentAccessRepository;
    const storage = createStorage();

    await expect(
      createDemandAttachmentDownloadUrl(
        "stranger-1",
        { demandId: "demand-1", storagePath: "demands/demand-1/brief.pdf" },
        repository,
        storage,
      ),
    ).rejects.toThrow("附件不存在或无权访问");
    expect(storage.createSignedDownloadUrl).not.toHaveBeenCalled();
  });
});
