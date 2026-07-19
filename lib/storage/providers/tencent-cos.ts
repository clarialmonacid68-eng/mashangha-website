import COS from "cos-nodejs-sdk-v5";

import { assertManagedObjectKey } from "@/lib/storage/managed-object";
import {
  readStorageDuration,
  type SignedDownloadInput,
  type SignedStorageUrl,
  type SignedUploadInput,
  type StorageProvider,
} from "@/lib/storage/provider";

const DEFAULT_DOWNLOAD_EXPIRES_SECONDS = 300;
const DEFAULT_UPLOAD_EXPIRES_SECONDS = 600;

export class TencentCosStorageProvider implements StorageProvider {
  private readonly bucket = requiredEnv("TENCENTCLOUD_COS_PRIVATE_BUCKET");
  private readonly client = new COS({
    SecretId: requiredEnv("TENCENTCLOUD_COS_SECRET_ID"),
    SecretKey: requiredEnv("TENCENTCLOUD_COS_SECRET_KEY"),
  });
  private readonly region = requiredEnv("TENCENTCLOUD_COS_REGION");

  async createSignedUploadUrl(
    input: SignedUploadInput,
  ): Promise<SignedStorageUrl> {
    assertManagedObjectKey(input.kind, input.key);
    const expiresIn = readStorageDuration(
      "TENCENTCLOUD_COS_UPLOAD_EXPIRES_SECONDS",
      DEFAULT_UPLOAD_EXPIRES_SECONDS,
    );
    const headers = {
      "Content-Type": input.contentType ?? "application/octet-stream",
    };

    return {
      bucket: this.bucket,
      expiresIn,
      headers,
      url: this.client.getObjectUrl({
        Bucket: this.bucket,
        Expires: expiresIn,
        Headers: headers,
        Key: input.key,
        Method: "PUT",
        Region: this.region,
        Sign: true,
      }),
    };
  }

  async createSignedDownloadUrl(
    input: SignedDownloadInput,
  ): Promise<SignedStorageUrl> {
    assertManagedObjectKey(input.kind, input.key);
    const expiresIn = readStorageDuration(
      "TENCENTCLOUD_COS_DOWNLOAD_EXPIRES_SECONDS",
      DEFAULT_DOWNLOAD_EXPIRES_SECONDS,
    );

    return {
      bucket: this.bucket,
      expiresIn,
      headers: {},
      url: this.client.getObjectUrl({
        Bucket: this.bucket,
        Expires: expiresIn,
        Key: input.key,
        Method: "GET",
        Region: this.region,
        Sign: true,
      }),
    };
  }
}

function requiredEnv(name: string) {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`missing_env:${name}`);
  }

  return value;
}
