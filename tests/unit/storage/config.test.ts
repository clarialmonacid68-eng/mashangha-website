import { afterEach, describe, expect, it, vi } from "vitest";

import { getStorageRuntimeConfig } from "@/lib/storage/config";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getStorageRuntimeConfig", () => {
  it("uses Supabase when no provider is configured", () => {
    expect(getStorageRuntimeConfig()).toEqual({ provider: "supabase" });
  });

  it("requires COS credentials and a private bucket", () => {
    vi.stubEnv("STORAGE_PROVIDER", "cos");

    expect(() => getStorageRuntimeConfig()).toThrow("COS 存储配置不完整");
  });

  it("rejects a non-positive COS signing expiry", () => {
    vi.stubEnv("STORAGE_PROVIDER", "cos");
    vi.stubEnv("TENCENTCLOUD_COS_PRIVATE_BUCKET", "private-123");
    vi.stubEnv("TENCENTCLOUD_COS_REGION", "ap-beijing");
    vi.stubEnv("TENCENTCLOUD_COS_SECRET_ID", "secret-id");
    vi.stubEnv("TENCENTCLOUD_COS_SECRET_KEY", "secret-key");
    vi.stubEnv("TENCENTCLOUD_COS_UPLOAD_EXPIRES_SECONDS", "0");

    expect(() => getStorageRuntimeConfig()).toThrow("COS 签名有效期不合法");
  });

  it("rejects an unknown provider", () => {
    vi.stubEnv("STORAGE_PROVIDER", "unknown");

    expect(() => getStorageRuntimeConfig()).toThrow("不支持的存储服务");
  });
});
