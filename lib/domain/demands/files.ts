import {
  getDemandRepository,
} from "@/lib/domain/demands/repository";
import {
  getStorageProvider,
  type StorageProvider,
} from "@/lib/storage/provider";

export type DemandAttachmentAccessRepository = {
  getAuthorizedAttachment(
    actorId: string,
    demandId: string,
    storagePath: string,
  ): Promise<{ storage_path: string } | null>;
};

export async function createDemandAttachmentDownloadUrl(
  actorId: string,
  input: { demandId: string; storagePath: string },
  repository: DemandAttachmentAccessRepository = getDemandAttachmentAccessRepository(),
  storage: StorageProvider = getStorageProvider(),
) {
  const attachment = await repository.getAuthorizedAttachment(
    actorId,
    input.demandId,
    input.storagePath,
  );

  if (!attachment) {
    throw new Error("附件不存在或无权访问");
  }

  return storage.createSignedDownloadUrl({
    kind: "demand_attachment",
    key: attachment.storage_path,
  });
}

function getDemandAttachmentAccessRepository(): DemandAttachmentAccessRepository {
  const repository = getDemandRepository();
  if (!("getAuthorizedAttachment" in repository)) {
    throw new Error("demand_attachment_access_unavailable");
  }
  return repository as DemandAttachmentAccessRepository;
}
