import {
  getDisputeRepository,
} from "@/lib/domain/disputes/repository";
import {
  getStorageProvider,
  type StorageProvider,
} from "@/lib/storage/provider";

export type DisputeEvidenceAccessRepository = {
  getAuthorizedEvidence(
    actorId: string,
    disputeId: string,
    storagePath: string,
  ): Promise<{ storage_path: string } | null>;
};

export async function createDisputeEvidenceDownloadUrl(
  actorId: string,
  input: { disputeId: string; storagePath: string },
  repository: DisputeEvidenceAccessRepository = getDisputeEvidenceAccessRepository(),
  storage: StorageProvider = getStorageProvider(),
) {
  const evidence = await repository.getAuthorizedEvidence(
    actorId,
    input.disputeId,
    input.storagePath,
  );

  if (!evidence) {
    throw new Error("证据不存在或无权访问");
  }

  return storage.createSignedDownloadUrl({
    kind: "dispute_evidence",
    key: evidence.storage_path,
  });
}

function getDisputeEvidenceAccessRepository(): DisputeEvidenceAccessRepository {
  const repository = getDisputeRepository();
  if (!("getAuthorizedEvidence" in repository)) {
    throw new Error("dispute_evidence_access_unavailable");
  }
  return repository as DisputeEvidenceAccessRepository;
}
