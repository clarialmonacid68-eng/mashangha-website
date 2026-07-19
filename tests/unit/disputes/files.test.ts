import { describe, expect, it, vi } from "vitest";

import { createDisputeEvidenceDownloadUrl } from "@/lib/domain/disputes/files";
import type { DisputeEvidenceAccessRepository } from "@/lib/domain/disputes/files";
import type { StorageProvider } from "@/lib/storage/provider";

function createStorage() {
  return {
    createSignedDownloadUrl: vi.fn().mockResolvedValue({
      bucket: "private-bucket",
      expiresIn: 300,
      headers: {},
      url: "https://signed.example/evidence",
    }),
    createSignedUploadUrl: vi.fn(),
  } as unknown as StorageProvider;
}

describe("dispute evidence signatures", () => {
  it("signs evidence only after the repository authorizes the actor", async () => {
    const repository = {
      getAuthorizedEvidence: vi.fn().mockResolvedValue({
        storage_path: "disputes/dispute-1/photo.png",
      }),
    } as DisputeEvidenceAccessRepository;
    const storage = createStorage();

    await createDisputeEvidenceDownloadUrl(
      "developer-1",
      { disputeId: "dispute-1", storagePath: "disputes/dispute-1/photo.png" },
      repository,
      storage,
    );

    expect(storage.createSignedDownloadUrl).toHaveBeenCalledWith({
      kind: "dispute_evidence",
      key: "disputes/dispute-1/photo.png",
    });
  });

  it("does not sign evidence for a stranger", async () => {
    const repository = {
      getAuthorizedEvidence: vi.fn().mockResolvedValue(null),
    } as DisputeEvidenceAccessRepository;
    const storage = createStorage();

    await expect(
      createDisputeEvidenceDownloadUrl(
        "stranger-1",
        { disputeId: "dispute-1", storagePath: "disputes/dispute-1/photo.png" },
        repository,
        storage,
      ),
    ).rejects.toThrow("证据不存在或无权访问");
    expect(storage.createSignedDownloadUrl).not.toHaveBeenCalled();
  });
});
