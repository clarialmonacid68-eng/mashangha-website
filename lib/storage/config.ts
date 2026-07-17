import type { StorageProviderName } from "@/lib/storage/types";

type CosStorageRuntimeConfig = {
  bucket: string;
  downloadExpiresIn: number;
  provider: "cos";
  region: string;
  secretId: string;
  secretKey: string;
  uploadExpiresIn: number;
};

export type StorageRuntimeConfig =
  | { provider: "supabase" }
  | CosStorageRuntimeConfig;

function requiredEnvironmentValue(name: string) {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error("COS 存储配置不完整");
  }

  return value;
}

function readPositiveInteger(name: string, fallback: number) {
  const value = process.env[name]?.trim();

  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("COS 签名有效期不合法");
  }

  return parsed;
}

export function getStorageRuntimeConfig(): StorageRuntimeConfig {
  const configured = (process.env.STORAGE_PROVIDER ?? "supabase")
    .trim()
    .toLowerCase() as StorageProviderName;

  if (configured === "supabase") {
    return { provider: "supabase" };
  }

  if (configured !== "cos") {
    throw new Error("不支持的存储服务");
  }

  return {
    bucket: requiredEnvironmentValue("TENCENTCLOUD_COS_PRIVATE_BUCKET"),
    downloadExpiresIn: readPositiveInteger(
      "TENCENTCLOUD_COS_DOWNLOAD_EXPIRES_SECONDS",
      300,
    ),
    provider: "cos",
    region: requiredEnvironmentValue("TENCENTCLOUD_COS_REGION"),
    secretId: requiredEnvironmentValue("TENCENTCLOUD_COS_SECRET_ID"),
    secretKey: requiredEnvironmentValue("TENCENTCLOUD_COS_SECRET_KEY"),
    uploadExpiresIn: readPositiveInteger(
      "TENCENTCLOUD_COS_UPLOAD_EXPIRES_SECONDS",
      600,
    ),
  };
}
