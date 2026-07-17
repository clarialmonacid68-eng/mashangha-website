import type { StorageRuntimeConfig } from "@/lib/storage/config";
import type { SignedUploadRequest, StorageProvider } from "@/lib/storage/types";

type CosConfig = Extract<StorageRuntimeConfig, { provider: "cos" }>;

export type CosStorageClient = {
  getObjectUrl(input: {
    Bucket: string;
    Expires: number;
    Key: string;
    Method: "GET" | "PUT";
    Region: string;
    Sign: true;
  }): string;
};

function privateBucketFor(input: { bucket: string }, config: CosConfig) {
  if (input.bucket !== "order-files") {
    throw new Error("COS 存储桶映射不存在");
  }

  return config.bucket;
}

function signedUrl(
  client: CosStorageClient,
  config: CosConfig,
  input: { bucket: string; expiresIn: number; key: string },
  method: "GET" | "PUT",
) {
  return client.getObjectUrl({
    Bucket: privateBucketFor(input, config),
    Expires:
      method === "GET" ? config.downloadExpiresIn : config.uploadExpiresIn,
    Key: input.key,
    Method: method,
    Region: config.region,
    Sign: true,
  });
}

export function createCosStorageProvider(
  client: CosStorageClient,
  config: CosConfig,
): StorageProvider {
  return {
    async createSignedDownloadUrl(input) {
      return signedUrl(client, config, input, "GET");
    },
    async createSignedUploadRequest(input): Promise<SignedUploadRequest> {
      return {
        kind: "url",
        storagePath: input.key,
        uploadUrl: signedUrl(client, config, input, "PUT"),
      };
    },
  };
}
