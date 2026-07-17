import { afterEach, describe, expect, it, vi } from "vitest";

import { createCosStorageProvider } from "@/lib/storage/cos-provider";
import { getStorageProvider } from "@/lib/storage/provider";
import { createSupabaseStorageProvider } from "@/lib/storage/supabase-provider";

const cosConfig = {
  bucket: "mshcode-private-1250000000",
  downloadExpiresIn: 300,
  provider: "cos" as const,
  region: "ap-beijing",
  secretId: "secret-id",
  secretKey: "secret-key",
  uploadExpiresIn: 600,
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("storage providers", () => {
  it("uses the stable key and configured expiry for COS download signing", async () => {
    const getObjectUrl = vi.fn(() => "https://cos.example/download");
    const provider = createCosStorageProvider({ getObjectUrl }, cosConfig);

    await expect(
      provider.createSignedDownloadUrl({
        bucket: "order-files",
        expiresIn: 300,
        key: "orders/order-1/file.pdf",
      }),
    ).resolves.toBe("https://cos.example/download");

    expect(getObjectUrl).toHaveBeenCalledWith({
      Bucket: "mshcode-private-1250000000",
      Expires: 300,
      Key: "orders/order-1/file.pdf",
      Method: "GET",
      Region: "ap-beijing",
      Sign: true,
    });
  });

  it("returns a direct PUT upload URL for COS", async () => {
    const getObjectUrl = vi.fn(() => "https://cos.example/upload");
    const provider = createCosStorageProvider({ getObjectUrl }, cosConfig);

    await expect(
      provider.createSignedUploadRequest({
        bucket: "order-files",
        contentType: "application/pdf",
        expiresIn: 600,
        key: "orders/order-1/file.pdf",
      }),
    ).resolves.toEqual({
      kind: "url",
      storagePath: "orders/order-1/file.pdf",
      uploadUrl: "https://cos.example/upload",
    });

    expect(getObjectUrl).toHaveBeenCalledWith({
      Bucket: "mshcode-private-1250000000",
      Expires: 600,
      Key: "orders/order-1/file.pdf",
      Method: "PUT",
      Region: "ap-beijing",
      Sign: true,
    });
  });

  it("keeps the current signed-token behavior for Supabase", async () => {
    const createSignedUploadUrl = vi.fn(async () => ({
      data: { token: "supabase-upload-token" },
      error: null,
    }));
    const createSignedUrl = vi.fn(async () => ({
      data: { signedUrl: "https://supabase.example/download" },
      error: null,
    }));
    const provider = createSupabaseStorageProvider({
      storage: {
        from: vi.fn(() => ({ createSignedUploadUrl, createSignedUrl })),
      },
    });

    await expect(
      provider.createSignedUploadRequest({
        bucket: "order-files",
        expiresIn: 600,
        key: "orders/order-1/file.pdf",
      }),
    ).resolves.toEqual({
      bucket: "order-files",
      kind: "supabase",
      storagePath: "orders/order-1/file.pdf",
      token: "supabase-upload-token",
    });
  });

  it("does not construct a Supabase provider when COS is selected", () => {
    vi.stubEnv("STORAGE_PROVIDER", "cos");
    vi.stubEnv("TENCENTCLOUD_COS_PRIVATE_BUCKET", cosConfig.bucket);
    vi.stubEnv("TENCENTCLOUD_COS_REGION", cosConfig.region);
    vi.stubEnv("TENCENTCLOUD_COS_SECRET_ID", cosConfig.secretId);
    vi.stubEnv("TENCENTCLOUD_COS_SECRET_KEY", cosConfig.secretKey);
    const createSupabaseProvider = vi.fn();

    const provider = getStorageProvider({
      createCosClient: () => ({ getObjectUrl: vi.fn() }),
      createSupabaseProvider,
      supabase: undefined,
    });

    expect(provider).toBeDefined();
    expect(createSupabaseProvider).not.toHaveBeenCalled();
  });
});
