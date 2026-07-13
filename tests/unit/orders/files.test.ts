import { describe, expect, it, vi } from "vitest";

import {
  createOrderFileDownloadUrl,
  createOrderFileUploadRequest,
} from "@/lib/domain/orders/files";
import type { OrderRepository, ParticipantOrder } from "@/lib/domain/orders/repository";
import type { StorageProvider } from "@/lib/storage/provider";

const participantOrder: ParticipantOrder = {
  amount_cents: 100_000,
  created_at: "2026-07-13T00:00:00.000Z",
  customer_id: "customer-1",
  demands: null,
  developer_id: "developer-1",
  id: "order-1",
  is_frozen: false,
  status: "in_progress",
};

function createRepository(overrides: Partial<OrderRepository> = {}) {
  return {
    getParticipantOrder: vi.fn().mockResolvedValue(participantOrder),
    listAttachments: vi.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as OrderRepository;
}

function createStorage() {
  return {
    createSignedDownloadUrl: vi.fn().mockResolvedValue({
      bucket: "mshcode-private-123",
      expiresIn: 300,
      headers: {},
      url: "https://signed.example/download",
    }),
    createSignedUploadUrl: vi.fn().mockResolvedValue({
      bucket: "mshcode-private-123",
      expiresIn: 600,
      headers: { "Content-Type": "application/pdf" },
      url: "https://signed.example/upload",
    }),
  } satisfies StorageProvider;
}

describe("order file signatures", () => {
  it("allows a participant to sign an upload for an unfrozen order", async () => {
    const repository = createRepository();
    const storage = createStorage();

    const result = await createOrderFileUploadRequest(
      "customer-1",
      {
        contentType: "application/pdf",
        fileName: "scope.pdf",
        orderId: "order-1",
        sizeBytes: 1_024,
      },
      repository,
      storage,
    );

    expect(result).toMatchObject({
      storagePath: expect.stringMatching(/^orders\/order-1\//),
      url: "https://signed.example/upload",
    });
    expect(storage.createSignedUploadUrl).toHaveBeenCalledWith(
      expect.objectContaining({ contentType: "application/pdf" }),
    );
  });

  it("does not sign an upload for a frozen order", async () => {
    const repository = createRepository({
      getParticipantOrder: vi.fn().mockResolvedValue({
        ...participantOrder,
        is_frozen: true,
      }),
    });
    const storage = createStorage();

    await expect(
      createOrderFileUploadRequest(
        "customer-1",
        {
          fileName: "scope.pdf",
          orderId: "order-1",
          sizeBytes: 1_024,
        },
        repository,
        storage,
      ),
    ).rejects.toThrow("订单已被运营冻结，暂不能操作");
    expect(storage.createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it("does not sign a download for an attachment outside the participant order", async () => {
    const repository = createRepository();
    const storage = createStorage();

    await expect(
      createOrderFileDownloadUrl(
        "customer-1",
        { orderId: "order-1", storagePath: "orders/order-1/other.pdf" },
        repository,
        storage,
      ),
    ).rejects.toThrow("附件不存在或无权访问");
    expect(storage.createSignedDownloadUrl).not.toHaveBeenCalled();
  });
});
