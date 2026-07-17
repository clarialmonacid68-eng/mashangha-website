import type { SignedUploadRequest, StorageProvider } from "@/lib/storage/types";

type SupabaseStorageBucket = {
  createSignedUploadUrl(path: string): Promise<{
    data: { token: string } | null;
    error: { message: string } | null;
  }>;
  createSignedUrl(path: string, expiresIn: number): Promise<{
    data: { signedUrl: string } | null;
    error: { message: string } | null;
  }>;
};

export type SupabaseStorageService = {
  storage: {
    from(bucket: string): SupabaseStorageBucket;
  };
};

export function createSupabaseStorageProvider(
  service: SupabaseStorageService,
): StorageProvider {
  return {
    async createSignedDownloadUrl(input) {
      const { data, error } = await service.storage
        .from(input.bucket)
        .createSignedUrl(input.key, input.expiresIn);

      if (error || !data) {
        throw new Error(error?.message ?? "生成下载签名失败");
      }

      return data.signedUrl;
    },
    async createSignedUploadRequest(input): Promise<SignedUploadRequest> {
      const { data, error } = await service.storage
        .from(input.bucket)
        .createSignedUploadUrl(input.key);

      if (error || !data) {
        throw new Error(error?.message ?? "生成上传签名失败");
      }

      return {
        bucket: input.bucket,
        kind: "supabase",
        storagePath: input.key,
        token: data.token,
      };
    },
  };
}
