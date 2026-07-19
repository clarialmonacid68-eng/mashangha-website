import { verifyManifestObjects } from "./lib/cos-target.mjs";
import { readManifest } from "./lib/manifest.mjs";
import {
  prepareMigrationReport,
  writeMigrationReport,
} from "./lib/migration-report.mjs";
import { createTencentCosTarget } from "./lib/tencent-cos-target.mjs";

const help = `Usage: node scripts/cos-migration/verify.mjs --manifest <absolute-path> --confirm-production-window`;

function parseArguments(argumentsList) {
  if (argumentsList.includes("--help")) return { help: true };
  if (
    argumentsList.length !== 3 ||
    argumentsList[0] !== "--manifest" ||
    !argumentsList[1] ||
    argumentsList[2] !== "--confirm-production-window"
  ) {
    throw new Error("cos_verify_arguments_invalid");
  }
  return { manifestPath: argumentsList[1] };
}

function targetBucket(environment) {
  const bucket = environment.TENCENTCLOUD_COS_PRIVATE_BUCKET?.trim();
  if (!bucket) throw new Error("missing_env:TENCENTCLOUD_COS_PRIVATE_BUCKET");
  return bucket;
}

export async function runVerifyCli(
  argumentsList = process.argv.slice(2),
  environment = process.env,
) {
  const options = parseArguments(argumentsList);
  if (options.help) return { help };
  const bucket = targetBucket(environment);
  await prepareMigrationReport({
    manifestPath: options.manifestPath,
    name: "verification-started.json",
    targetBucket: bucket,
  });
  const summary = await verifyManifestObjects({
    manifest: await readManifest(options.manifestPath),
    target: createTencentCosTarget(environment),
  });
  await writeMigrationReport({
    manifestPath: options.manifestPath,
    name: "verification-summary.json",
    summary,
    targetBucket: bucket,
  });
  return {
    summary,
  };
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  try {
    const result = await runVerifyCli();
    console.log(result.help ?? JSON.stringify(result.summary));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "cos_verify_failed");
    process.exitCode = 1;
  }
}
