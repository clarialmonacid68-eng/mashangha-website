import { afterEach, describe, expect, it, vi } from "vitest";

import { getStorageProvider } from "@/lib/storage/provider";

function setCosEnv() {
  vi.stubEnv("STORAGE_PROVIDER", "cos");
  vi.stubEnv("TENCENTCLOUD_COS_SECRET_ID", "test-secret-id");
  vi.stubEnv("TENCENTCLOUD_COS_SECRET_KEY", "test-secret-key");
  vi.stubEnv("TENCENTCLOUD_COS_PRIVATE_BUCKET", "mshcode-private-123");
  vi.stubEnv("TENCENTCLOUD_COS_REGION", "ap-beijing");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("storage provider", () => {
  it("creates a private COS PUT signature bound to the content type", async () => {
    setCosEnv();

    const signed = await getStorageProvider().createSignedUploadUrl({
      contentType: "application/pdf",
      kind: "order_attachment",
      key: "orders/order-1/scope.pdf",
    });

    expect(signed).toMatchObject({
      bucket: "mshcode-private-123",
      expiresIn: 600,
      headers: { "Content-Type": "application/pdf" },
    });
    expect(signed.url).toContain("q-signature=");
    expect(signed.url).toContain("q-sign-algorithm=");
  });

  it("fails closed when the configured storage provider is invalid", () => {
    vi.stubEnv("STORAGE_PROVIDER", "not-a-provider");

    expect(() => getStorageProvider()).toThrow("storage_provider_invalid");
  });

  it("normalizes the configured provider name before selecting COS", async () => {
    setCosEnv();
    vi.stubEnv("STORAGE_PROVIDER", " COS ");

    const signed = await getStorageProvider().createSignedDownloadUrl({
      kind: "order_attachment",
      key: "orders/order-1/scope.pdf",
    });

    expect(signed.url).toContain("q-signature=");
  });

  it("rejects whitespace-only COS configuration values", () => {
    setCosEnv();
    vi.stubEnv("TENCENTCLOUD_COS_PRIVATE_BUCKET", "   ");

    expect(() => getStorageProvider()).toThrow(
      "missing_env:TENCENTCLOUD_COS_PRIVATE_BUCKET",
    );
  });

  it("rejects a COS signature for an object key outside its declared kind", async () => {
    setCosEnv();

    await expect(
      getStorageProvider().createSignedDownloadUrl({
        kind: "avatar",
        key: "orders/order-1/scope.pdf",
      }),
    ).rejects.toThrow("受管对象键不合法");
  });
});
