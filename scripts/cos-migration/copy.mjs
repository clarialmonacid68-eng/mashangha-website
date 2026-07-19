import { copyManifestObjects } from "./lib/cos-target.mjs";
import { readManifest } from "./lib/manifest.mjs";
import { createTencentCosTarget } from "./lib/tencent-cos-target.mjs";
import { createSupabaseStorageSource } from "./inventory.mjs";

const help = `Usage: node scripts/cos-migration/copy.mjs --manifest <absolute-path> --confirm-empty-target --confirm-production-window`;

function parseArguments(argumentsList) {
  if (argumentsList.includes("--help")) return { help: true };
  if (
    argumentsList.length !== 4 ||
    argumentsList[0] !== "--manifest" ||
    !argumentsList[1] ||
    argumentsList[2] !== "--confirm-empty-target" ||
    argumentsList[3] !== "--confirm-production-window"
  ) {
    throw new Error("cos_copy_arguments_invalid");
  }
  return { manifestPath: argumentsList[1] };
}

export async function runCopyCli(
  argumentsList = process.argv.slice(2),
  environment = process.env,
) {
  const options = parseArguments(argumentsList);
  if (options.help) return { help };
  const manifest = await readManifest(options.manifestPath);
  return {
    summary: await copyManifestObjects({
      manifest,
      source: createSupabaseStorageSource(environment),
      target: createTencentCosTarget(environment),
    }),
  };
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  try {
    const result = await runCopyCli();
    console.log(result.help ?? JSON.stringify(result.summary));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "cos_copy_failed");
    process.exitCode = 1;
  }
}
