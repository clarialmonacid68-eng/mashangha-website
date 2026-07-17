import { describe, expect, it, vi } from "vitest";

import {
  createOrderFileDownloadUrl,
  createOrderFileUploadRequest,
} from "@/lib/domain/orders/service";
import type { StorageProvider } from "@/lib/storage/types";

type QueryResult = {
  data: Record<string, unknown> | null;
  error: { message: string } | null;
};

class FakeOrderStorageService {
  constructor(private readonly results: QueryResult[]) {}

  from() {
    return this;
  }

  select() {
    return this;
  }

  eq() {
    return this;
  }

  maybeSingle() {
    return Promise.resolve(
      this.results.shift() ?? { data: null, error: null },
    );
  }
}

function createProvider() {
  return {
    createSignedDownloadUrl: vi.fn(async () => "https://cos.example/download"),
    createSignedUploadRequest: vi.fn(async () => ({
      kind: "url" as const,
      storagePath: "orders/order-1/file.pdf",
      uploadUrl: "https://cos.example/upload",
    })),
  } satisfies StorageProvider;
}

describe("order storage provider boundary", () => {
  it("does not request an upload signature for a nonparticipant", async () => {
    const provider = createProvider();
    const service = new FakeOrderStorageService([
      {
        data: { customer_id: "customer-1", developer_id: "developer-1" },
        error: null,
      },
    ]);

    await expect(
      createOrderFileUploadRequest(
        service as never,
        "stranger-1",
        {
          contentType: "application/pdf",
          fileName: "file.pdf",
          orderId: "order-1",
          sizeBytes: 1024,
        },
        provider,
      ),
    ).rejects.toThrow("无权访问该订单");

    expect(provider.createSignedUploadRequest).not.toHaveBeenCalled();
  });

  it("uses the injected provider only after participant and freeze checks", async () => {
    const provider = createProvider();
    const service = new FakeOrderStorageService([
      {
        data: { customer_id: "customer-1", developer_id: "developer-1" },
        error: null,
      },
      { data: { is_frozen: false }, error: null },
    ]);

    await expect(
      createOrderFileUploadRequest(
        service as never,
        "customer-1",
        {
          contentType: "application/pdf",
          fileName: "file.pdf",
          orderId: "order-1",
          sizeBytes: 1024,
        },
        provider,
      ),
    ).resolves.toEqual({
      kind: "url",
      storagePath: "orders/order-1/file.pdf",
      uploadUrl: "https://cos.example/upload",
    });

    expect(provider.createSignedUploadRequest).toHaveBeenCalledWith(
      expect.objectContaining({ bucket: "order-files", expiresIn: 600 }),
    );
  });

  it("does not request a download signature when the attachment is absent", async () => {
    const provider = createProvider();
    const service = new FakeOrderStorageService([
      {
        data: { customer_id: "customer-1", developer_id: "developer-1" },
        error: null,
      },
      { data: null, error: null },
    ]);

    await expect(
      createOrderFileDownloadUrl(
        service as never,
        "customer-1",
        { orderId: "order-1", storagePath: "orders/order-1/missing.pdf" },
        provider,
      ),
    ).rejects.toThrow("附件不存在或无权访问");

    expect(provider.createSignedDownloadUrl).not.toHaveBeenCalled();
  });

  it("uses the injected provider after attachment ownership is confirmed", async () => {
    const provider = createProvider();
    const service = new FakeOrderStorageService([
      {
        data: { customer_id: "customer-1", developer_id: "developer-1" },
        error: null,
      },
      { data: { id: "attachment-1" }, error: null },
    ]);

    await expect(
      createOrderFileDownloadUrl(
        service as never,
        "customer-1",
        { orderId: "order-1", storagePath: "orders/order-1/file.pdf" },
        provider,
      ),
    ).resolves.toEqual({
      expiresIn: 300,
      signedUrl: "https://cos.example/download",
    });

    expect(provider.createSignedDownloadUrl).toHaveBeenCalledWith({
      bucket: "order-files",
      expiresIn: 300,
      key: "orders/order-1/file.pdf",
    });
  });
});
