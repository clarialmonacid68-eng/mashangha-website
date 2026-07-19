import { createServiceClient } from "@/lib/auth/server";
import {
  assertManagedObjectKey,
  storageBucketForKind,
} from "@/lib/storage/managed-object";
import {
  readStorageDuration,
  type SignedDownloadInput,
  type SignedStorageUrl,
  type SignedUploadInput,
  type StorageProvider,
} from "@/lib/storage/provider";

const DEFAULT_DOWNLOAD_EXPIRES_SECONDS = 300;
const DEFAULT_UPLOAD_EXPIRES_SECONDS = 600;

export class SupabaseStorageProvider implements StorageProvider {
  async createSignedUploadUrl(
    input: SignedUploadInput,
  ): Promise<SignedStorageUrl> {
    assertManagedObjectKey(input.kind, input.key);
    const bucket = storageBucketForKind(input.kind);
    const { data, error } = await createServiceClient()
      .storage.from(bucket)
      .createSignedUploadUrl(input.key);

    if (error || !data) {
      throw new Error(error?.message ?? "生成上传签名失败");
    }

    return {
      bucket,
      expiresIn: readStorageDuration(
        "TENCENTCLOUD_COS_UPLOAD_EXPIRES_SECONDS",
        DEFAULT_UPLOAD_EXPIRES_SECONDS,
      ),
      headers: {
        "Content-Type": input.contentType ?? "application/octet-stream",
        "x-upsert": "false",
      },
      url: data.signedUrl,
    };
  }

  async createSignedDownloadUrl(
    input: SignedDownloadInput,
  ): Promise<SignedStorageUrl> {
    assertManagedObjectKey(input.kind, input.key);
    const bucket = storageBucketForKind(input.kind);
    const expiresIn = readStorageDuration(
      "TENCENTCLOUD_COS_DOWNLOAD_EXPIRES_SECONDS",
      DEFAULT_DOWNLOAD_EXPIRES_SECONDS,
    );
    const { data, error } = await createServiceClient()
      .storage.from(bucket)
      .createSignedUrl(input.key, expiresIn);

    if (error || !data) {
      throw new Error(error?.message ?? "生成下载签名失败");
    }

    return {
      bucket,
      expiresIn,
      headers: {},
      url: data.signedUrl,
    };
  }
}
