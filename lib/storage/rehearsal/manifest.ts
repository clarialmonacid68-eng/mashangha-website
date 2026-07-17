import type {
  RehearsalManifestEntry,
  RehearsalPlan,
} from "@/lib/storage/rehearsal/types";

function assertUniqueKeys(entries: RehearsalManifestEntry[]) {
  const keys = new Set<string>();

  for (const entry of entries) {
    if (keys.has(entry.key)) {
      throw new Error("对象键重复");
    }
    keys.add(entry.key);
  }
}

function parseEntry(line: string): RehearsalManifestEntry {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new Error("预演清单不合法");
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("预演清单不合法");
  }

  const record = value as Record<string, unknown>;
  const allowedKeys = new Set(["key", "sizeBytes", "sourceEtag"]);
  if (Object.keys(record).some((key) => !allowedKeys.has(key))) {
    throw new Error("预演清单不合法");
  }
  if (
    typeof record.key !== "string" ||
    !record.key ||
    !Number.isInteger(record.sizeBytes) ||
    (record.sizeBytes as number) < 0 ||
    (record.sourceEtag !== undefined && typeof record.sourceEtag !== "string")
  ) {
    throw new Error("预演清单不合法");
  }

  return {
    key: record.key,
    sizeBytes: record.sizeBytes as number,
    ...(record.sourceEtag === undefined
      ? {}
      : { sourceEtag: record.sourceEtag }),
  };
}

export function parseManifest(contents: string): RehearsalPlan {
  const objects = contents
    .split("\n")
    .filter(Boolean)
    .map(parseEntry)
    .sort((left, right) => left.key.localeCompare(right.key));
  assertUniqueKeys(objects);

  return {
    objects,
    totalBytes: objects.reduce((sum, object) => sum + object.sizeBytes, 0),
  };
}

export function serializeManifest(plan: RehearsalPlan) {
  const objects = [...plan.objects].sort((left, right) =>
    left.key.localeCompare(right.key),
  );
  assertUniqueKeys(objects);

  return `${objects.map((object) => JSON.stringify(object)).join("\n")}\n`;
}
