import { createHash } from "node:crypto";

import type {
  RehearsalManifestEntry,
  RehearsalObjectStore,
  RehearsalPlan,
} from "@/lib/storage/rehearsal/types";

function assertUniqueKeys(entries: RehearsalManifestEntry[]) {
  const seen = new Set<string>();

  for (const entry of entries) {
    if (seen.has(entry.key)) {
      throw new Error("对象键重复");
    }
    seen.add(entry.key);
  }
}

function sha256(contents: Buffer) {
  return createHash("sha256").update(contents).digest("hex");
}

function sampleEntries(entries: RehearsalManifestEntry[]) {
  const sampleSize = Math.min(entries.length, 100);
  if (sampleSize === entries.length) {
    return entries;
  }

  const step = entries.length / sampleSize;
  return Array.from(
    { length: sampleSize },
    (_, index) => entries[Math.floor(index * step)]!,
  );
}

export async function createPlan(
  source: RehearsalObjectStore,
  options: { prefix?: string } = {},
): Promise<RehearsalPlan> {
  const objects = (await source.list(options.prefix ?? ""))
    .map((object) => ({
      key: object.key,
      sizeBytes: object.sizeBytes,
      sourceEtag: object.etag,
    }))
    .sort((left, right) => left.key.localeCompare(right.key));

  assertUniqueKeys(objects);

  return {
    objects,
    totalBytes: objects.reduce((sum, object) => sum + object.sizeBytes, 0),
  };
}

export async function copyManifest(
  source: RehearsalObjectStore,
  target: RehearsalObjectStore,
  plan: RehearsalPlan,
) {
  assertUniqueKeys(plan.objects);

  let copied = 0;
  let unchanged = 0;

  for (const object of plan.objects) {
    const existing = await target.stat(object.key);
    if (existing?.sizeBytes === object.sizeBytes) {
      unchanged += 1;
      continue;
    }

    const contents = await source.read(object.key);
    if (contents.byteLength !== object.sizeBytes) {
      throw new Error("源对象大小不一致");
    }

    await target.write(object.key, contents);
    copied += 1;
  }

  return { copied, unchanged };
}

export async function verifyManifest(
  source: RehearsalObjectStore,
  target: RehearsalObjectStore,
  plan: RehearsalPlan,
) {
  assertUniqueKeys(plan.objects);

  for (const entry of plan.objects) {
    const sourceObject = await source.stat(entry.key);
    const targetObject = await target.stat(entry.key);

    if (!sourceObject || !targetObject) {
      throw new Error("对象缺失");
    }

    if (
      sourceObject.sizeBytes !== entry.sizeBytes ||
      targetObject.sizeBytes !== entry.sizeBytes
    ) {
      throw new Error("对象大小不一致");
    }
  }

  const targetObjects = await target.list();
  if (targetObjects.length !== plan.objects.length) {
    throw new Error("对象数量不一致");
  }

  for (const entry of sampleEntries(plan.objects)) {
    const [sourceContents, targetContents] = await Promise.all([
      source.read(entry.key),
      target.read(entry.key),
    ]);

    if (sha256(sourceContents) !== sha256(targetContents)) {
      throw new Error("对象摘要不一致");
    }
  }

  return {
    objectCount: plan.objects.length,
    totalBytes: plan.totalBytes,
  };
}
