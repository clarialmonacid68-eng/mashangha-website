import { createHash } from "node:crypto";

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

function assertManifestObject(manifestObject, contents) {
  if (contents.length !== manifestObject.sizeBytes) {
    throw new Error("source_object_size_mismatch");
  }
  if (sha256(contents) !== manifestObject.sha256) {
    throw new Error("source_object_sha256_mismatch");
  }
}

export async function copyManifestObjects({ manifest, source, target }) {
  let totalBytes = 0;
  for (const manifestObject of manifest) {
    const contents = await source.readObject(
      manifestObject.sourceBucket,
      manifestObject.key,
    );
    assertManifestObject(manifestObject, contents);
    await target.putObject({
      acl: "private",
      contentType: manifestObject.contentType,
      contents,
      key: manifestObject.key,
    });
    const details = await target.headObject(manifestObject.key);
    if (details.sizeBytes !== manifestObject.sizeBytes) {
      throw new Error("target_object_size_mismatch");
    }
    totalBytes += manifestObject.sizeBytes;
  }
  return { objectCount: manifest.length, totalBytes };
}

export async function verifyManifestObjects({ manifest, target }) {
  let totalBytes = 0;
  for (const manifestObject of manifest) {
    const contents = await target.getObject(manifestObject.key);
    if (contents.length !== manifestObject.sizeBytes) {
      throw new Error("target_object_size_mismatch");
    }
    if (sha256(contents) !== manifestObject.sha256) {
      throw new Error("target_object_sha256_mismatch");
    }
    totalBytes += manifestObject.sizeBytes;
  }
  return { objectCount: manifest.length, totalBytes };
}
