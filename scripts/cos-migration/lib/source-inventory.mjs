import { createHash } from "node:crypto";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

export function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

async function ensureNewPrivateDirectory(path) {
  if (!isAbsolute(path)) throw new Error("report_directory_must_be_absolute");
  await mkdir(dirname(path), { mode: 0o700, recursive: true });
  try {
    await lstat(path);
    throw new Error("report_directory_already_exists");
  } catch (error) {
    if (error instanceof Error && error.message === "report_directory_already_exists") {
      throw error;
    }
  }
  await mkdir(path, { mode: 0o700, recursive: false });
  await lstat(path);
}

function manifestLine(object) {
  return JSON.stringify({
    contentType: object.contentType ?? null,
    key: object.key,
    sha256: object.sha256,
    sizeBytes: object.sizeBytes,
    sourceBucket: object.sourceBucket,
  });
}

export async function runSourceInventory({ reportDirectory, source }) {
  const directory = resolve(reportDirectory);
  await ensureNewPrivateDirectory(directory);

  const buckets = (await source.listBuckets()).slice().sort();
  const bucketSummaries = [];
  const objects = [];
  const seenKeys = new Set();
  const startedAt = new Date().toISOString();

  for (const sourceBucket of buckets) {
    const bucketObjects = await source.listObjects(sourceBucket);
    let bucketBytes = 0;
    let bucketObjectCount = 0;
    for (const object of bucketObjects.slice().sort((left, right) => left.key.localeCompare(right.key))) {
      if (!object.key || object.key.includes("..") || object.key.startsWith("/")) {
        throw new Error("source_object_key_invalid");
      }
      if (seenKeys.has(object.key)) throw new Error("source_object_key_collision");
      seenKeys.add(object.key);

      const contents = await source.readObject(sourceBucket, object.key);
      const sizeBytes = Buffer.byteLength(contents);
      if (sizeBytes !== object.sizeBytes) throw new Error("source_object_size_mismatch");
      objects.push({
        contentType: object.contentType ?? null,
        key: object.key,
        sha256: sha256(contents),
        sizeBytes,
        sourceBucket,
      });
      bucketBytes += sizeBytes;
      bucketObjectCount += 1;
    }
    bucketSummaries.push({
      name: sourceBucket,
      objectCount: bucketObjectCount,
      totalBytes: bucketBytes,
    });
  }

  const lines = objects.map(manifestLine);
  const manifest = `${lines.join("\n")}\n`;
  const summary = {
    bucketCount: buckets.length,
    buckets,
    bucketSummaries,
    completedAt: new Date().toISOString(),
    manifestSha256: sha256(manifest),
    objectCount: objects.length,
    startedAt,
    totalBytes: objects.reduce((total, object) => total + object.sizeBytes, 0),
    toolVersion: "mshcode-cos-migration/1",
  };
  await writeFile(resolve(directory, "manifest.jsonl"), manifest, { mode: 0o600 });
  await writeFile(
    resolve(directory, "summary.json"),
    `${JSON.stringify(summary)}\n`,
    { mode: 0o600 },
  );
  return summary;
}
