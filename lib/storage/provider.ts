import COS from "cos-nodejs-sdk-v5";

import {
  createCosStorageProvider,
  type CosStorageClient,
} from "@/lib/storage/cos-provider";
import { getStorageRuntimeConfig } from "@/lib/storage/config";
import {
  createSupabaseStorageProvider,
  type SupabaseStorageService,
} from "@/lib/storage/supabase-provider";
import type { StorageProvider } from "@/lib/storage/types";

type StorageProviderDependencies = {
  createCosClient?: (input: {
    secretId: string;
    secretKey: string;
  }) => CosStorageClient;
  createSupabaseProvider?: (
    service: SupabaseStorageService,
  ) => StorageProvider;
  supabase?: SupabaseStorageService;
};

function createDefaultCosClient(input: {
  secretId: string;
  secretKey: string;
}): CosStorageClient {
  return new COS({
    SecretId: input.secretId,
    SecretKey: input.secretKey,
  });
}

export function getStorageProvider(
  dependencies: StorageProviderDependencies,
): StorageProvider {
  const config = getStorageRuntimeConfig();

  if (config.provider === "cos") {
    const client = (dependencies.createCosClient ?? createDefaultCosClient)({
      secretId: config.secretId,
      secretKey: config.secretKey,
    });

    return createCosStorageProvider(client, config);
  }

  if (!dependencies.supabase) {
    throw new Error("Supabase 存储客户端不可用");
  }

  return (dependencies.createSupabaseProvider ?? createSupabaseStorageProvider)(
    dependencies.supabase,
  );
}
