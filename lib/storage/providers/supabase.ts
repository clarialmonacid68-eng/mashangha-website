import { createServiceClient } from "@/lib/auth/server";
import { ORDER_FILES_BUCKET } from "@/lib/storage/policy";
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
    const { data, error } = await createServiceClient()
      .storage.from(ORDER_FILES_BUCKET)
      .createSignedUploadUrl(input.key);

    if (error || !data) {
      throw new Error(error?.message ?? "生成上传签名失败");
    }

    return {
      bucket: ORDER_FILES_BUCKET,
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
    const expiresIn = readStorageDuration(
      "TENCENTCLOUD_COS_DOWNLOAD_EXPIRES_SECONDS",
      DEFAULT_DOWNLOAD_EXPIRES_SECONDS,
    );
    const { data, error } = await createServiceClient()
      .storage.from(ORDER_FILES_BUCKET)
      .createSignedUrl(input.key, expiresIn);

    if (error || !data) {
      throw new Error(error?.message ?? "生成下载签名失败");
    }

    return {
      bucket: ORDER_FILES_BUCKET,
      expiresIn,
      headers: {},
      url: data.signedUrl,
    };
  }
}
