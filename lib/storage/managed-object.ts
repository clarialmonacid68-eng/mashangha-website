export const managedObjectKinds = [
  "order_attachment",
  "demand_attachment",
  "dispute_evidence",
  "avatar",
] as const;

export type ManagedObjectKind = (typeof managedObjectKinds)[number];

const prefixByKind: Record<ManagedObjectKind, string> = {
  order_attachment: "orders/",
  demand_attachment: "demands/",
  dispute_evidence: "disputes/",
  avatar: "avatars/",
};

const bucketEnvByKind: Record<ManagedObjectKind, string> = {
  order_attachment: "SUPABASE_STORAGE_ORDER_ATTACHMENT_BUCKET",
  demand_attachment: "SUPABASE_STORAGE_DEMAND_ATTACHMENT_BUCKET",
  dispute_evidence: "SUPABASE_STORAGE_DISPUTE_EVIDENCE_BUCKET",
  avatar: "SUPABASE_STORAGE_AVATAR_BUCKET",
};

export function assertManagedObjectKey(kind: ManagedObjectKind, key: string) {
  if (
    !key ||
    key.includes("..") ||
    key.includes("\\") ||
    !key.startsWith(prefixByKind[kind])
  ) {
    throw new Error("受管对象键不合法");
  }
}

export function storageBucketForKind(
  kind: ManagedObjectKind,
  environment: Record<string, string | undefined> = process.env,
) {
  if (kind === "order_attachment") {
    return environment.SUPABASE_STORAGE_ORDER_ATTACHMENT_BUCKET?.trim() || "order-files";
  }

  const bucket = environment[bucketEnvByKind[kind]]?.trim();
  if (!bucket) {
    throw new Error(`storage_bucket_missing:${kind}`);
  }

  return bucket;
}
