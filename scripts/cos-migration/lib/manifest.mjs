import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

export async function readManifest(path) {
  if (!isAbsolute(path)) throw new Error("manifest_path_must_be_absolute");
  const contents = await readFile(resolve(path), "utf8");
  const entries = contents
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  if (!entries.length) throw new Error("manifest_empty");
  for (const entry of entries) {
    if (
      !entry ||
      typeof entry.sourceBucket !== "string" ||
      typeof entry.key !== "string" ||
      typeof entry.sizeBytes !== "number" ||
      typeof entry.sha256 !== "string"
    ) {
      throw new Error("manifest_invalid");
    }
  }
  return entries;
}
