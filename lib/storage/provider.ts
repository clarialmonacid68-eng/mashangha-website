import { SupabaseStorageProvider } from "@/lib/storage/providers/supabase";
import { TencentCosStorageProvider } from "@/lib/storage/providers/tencent-cos";
import type { ManagedObjectKind } from "@/lib/storage/managed-object";

export type SignedStorageUrl = {
  bucket: string;
  expiresIn: number;
  headers: Record<string, string>;
  url: string;
};

export type SignedUploadInput = {
  contentType?: string | null;
  kind: ManagedObjectKind;
  key: string;
};

export type SignedDownloadInput = {
  kind: ManagedObjectKind;
  key: string;
};

export type StorageProvider = {
  createSignedDownloadUrl(input: SignedDownloadInput): Promise<SignedStorageUrl>;
  createSignedUploadUrl(input: SignedUploadInput): Promise<SignedStorageUrl>;
};

export function getStorageProvider(): StorageProvider {
  const provider = (process.env.STORAGE_PROVIDER ?? "supabase")
    .trim()
    .toLowerCase();

  if (provider === "cos") {
    return new TencentCosStorageProvider();
  }

  if (provider === "supabase") {
    return new SupabaseStorageProvider();
  }

  throw new Error("storage_provider_invalid");
}

export function readStorageDuration(name: string, fallback: number) {
  const value = Number(process.env[name]?.trim());

  return Number.isInteger(value) && value > 0 ? value : fallback;
}
