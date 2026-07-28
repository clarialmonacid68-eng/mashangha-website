import { createClient } from "@supabase/supabase-js";

import { runSourceInventory } from "./lib/source-inventory.mjs";

const help = `Usage: node scripts/cos-migration/inventory.mjs --confirm-read-only-source --report-dir <absolute-dir>`;

function parseArguments(argumentsList) {
  if (argumentsList.includes("--help")) return { help: true };
  if (
    argumentsList.length !== 3 ||
    argumentsList[0] !== "--confirm-read-only-source" ||
    argumentsList[1] !== "--report-dir" ||
    !argumentsList[2]
  ) {
    throw new Error("source_inventory_arguments_invalid");
  }
  return { reportDirectory: argumentsList[2] };
}

function requiredEnvironment(environment, name) {
  const value = environment[name]?.trim();
  if (!value) throw new Error(`missing_env:${name}`);
  return value;
}

export function createSupabaseStorageSource(environment) {
  const client = createClient(
    requiredEnvironment(environment, "SOURCE_SUPABASE_URL"),
    requiredEnvironment(environment, "SOURCE_SUPABASE_STORAGE_READ_TOKEN"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  return {
    async listBuckets() {
      const { data, error } = await client.storage.listBuckets();
      if (error) throw new Error(`source_bucket_list_failed:${error.message}`);
      return (data ?? []).map((bucket) => bucket.name);
    },
    async listObjects(bucket) {
      const objects = [];
      const walk = async (prefix) => {
        let offset = 0;
        while (true) {
          const { data, error } = await client.storage.from(bucket).list(prefix, {
            limit: 1_000,
            offset,
            sortBy: { column: "name", order: "asc" },
          });
          if (error) throw new Error(`source_object_list_failed:${bucket}:${error.message}`);
          if (!data?.length) return;
          for (const entry of data) {
            const key = prefix ? `${prefix}/${entry.name}` : entry.name;
            if (!entry.id) {
              await walk(key);
              continue;
            }
            const sizeBytes = Number(entry.metadata?.size);
            if (!Number.isInteger(sizeBytes) || sizeBytes < 0) {
              throw new Error(`source_object_metadata_invalid:${bucket}:${key}`);
            }
            objects.push({
              contentType: entry.metadata?.mimetype ?? null,
              key,
              sizeBytes,
            });
          }
          if (data.length < 1_000) return;
          offset += data.length;
        }
      };
      await walk("");
      return objects;
    },
    async readObject(bucket, key) {
      const { data, error } = await client.storage.from(bucket).download(key);
      if (error || !data) {
        throw new Error(`source_object_download_failed:${bucket}:${key}:${error?.message ?? "empty"}`);
      }
      return Buffer.from(await data.arrayBuffer());
    },
  };
}

export async function runInventoryCli(
  argumentsList = process.argv.slice(2),
  environment = process.env,
) {
  const options = parseArguments(argumentsList);
  if (options.help) return { help };

  const summary = await runSourceInventory({
    reportDirectory: options.reportDirectory,
    source: createSupabaseStorageSource(environment),
  });
  return { summary };
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  try {
    const result = await runInventoryCli();
    console.log(result.help ?? JSON.stringify(result.summary));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "source_inventory_failed");
    process.exitCode = 1;
  }
}
