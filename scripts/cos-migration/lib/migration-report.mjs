import { createHash } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

async function privateManifestContext(manifestPath) {
  if (!isAbsolute(manifestPath)) throw new Error("manifest_path_must_be_absolute");
  const resolvedManifestPath = resolve(manifestPath);
  const reportDirectory = dirname(resolvedManifestPath);
  const [manifest, directory] = await Promise.all([
    stat(resolvedManifestPath),
    stat(reportDirectory),
  ]);
  if (!manifest.isFile() || (manifest.mode & 0o077) !== 0) {
    throw new Error("migration_manifest_insecure");
  }
  if (!directory.isDirectory() || (directory.mode & 0o077) !== 0) {
    throw new Error("migration_report_directory_insecure");
  }
  return {
    manifestSha256: sha256(await readFile(resolvedManifestPath)),
    reportDirectory,
  };
}

function reportPath(reportDirectory, name) {
  if (!/^[a-z][a-z-]*\.json$/.test(name)) {
    throw new Error("migration_report_name_invalid");
  }
  return resolve(reportDirectory, name);
}

export async function prepareMigrationReport({ manifestPath, name, targetBucket }) {
  const context = await privateManifestContext(manifestPath);
  try {
    await writeFile(
      reportPath(context.reportDirectory, name),
      `${JSON.stringify({
        manifestSha256: context.manifestSha256,
        startedAt: new Date().toISOString(),
        targetBucket,
      })}\n`,
      { flag: "wx", mode: 0o600 },
    );
  } catch (error) {
    if (error && typeof error === "object" && error.code === "EEXIST") {
      throw new Error("migration_report_already_exists");
    }
    throw error;
  }
}

export async function writeMigrationReport({ manifestPath, name, summary, targetBucket }) {
  const context = await privateManifestContext(manifestPath);
  try {
    await writeFile(
      reportPath(context.reportDirectory, name),
      `${JSON.stringify({
        completedAt: new Date().toISOString(),
        failedKeys: [],
        manifestSha256: context.manifestSha256,
        objectCount: summary.objectCount,
        targetBucket,
        totalBytes: summary.totalBytes,
      })}\n`,
      { flag: "wx", mode: 0o600 },
    );
  } catch (error) {
    if (error && typeof error === "object" && error.code === "EEXIST") {
      throw new Error("migration_report_already_exists");
    }
    throw error;
  }
}
