import {
  managedObjectKinds,
  type ManagedObjectKind,
} from "@/lib/storage/managed-object";

export type ManagedDownloadRequest = {
  kind: ManagedObjectKind;
  resourceId: string;
  storagePath: string;
};

export function parseManagedDownloadRequest(value: unknown): ManagedDownloadRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("下载请求不合法");
  }

  const input = value as Record<string, unknown>;
  if (
    typeof input.kind !== "string" ||
    !managedObjectKinds.includes(input.kind as ManagedObjectKind) ||
    typeof input.resourceId !== "string" ||
    !input.resourceId ||
    typeof input.storagePath !== "string" ||
    !input.storagePath
  ) {
    throw new Error("下载请求不合法");
  }

  return {
    kind: input.kind as ManagedObjectKind,
    resourceId: input.resourceId,
    storagePath: input.storagePath,
  };
}
