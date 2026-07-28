import { describe, expect, it, vi } from "vitest";

import {
  copyManifestObjects,
  verifyManifestObjects,
  type CosTargetClient,
  type ManagedObjectManifestEntry,
  type SourceObjectReader,
} from "@/scripts/cos-migration/lib/cos-target";

const contents = Buffer.from("scope");
const manifest: ManagedObjectManifestEntry[] = [
  {
    contentType: "application/pdf",
    key: "orders/order-1/scope.pdf",
    sha256: "5f161c9149882e0e10124bc5dd5c11f0fbe8ec452edd52bcec76b01e9252cb33",
    sizeBytes: contents.length,
    sourceBucket: "order-files",
  },
];

function createSource(): SourceObjectReader {
  return { readObject: vi.fn().mockResolvedValue(contents) };
}

function createTarget(): CosTargetClient {
  const objects = new Map<string, Buffer>();
  return {
    getObject: vi.fn(async (key: string) => objects.get(key) ?? Buffer.alloc(0)),
    headObject: vi.fn(async (key: string) => ({ sizeBytes: objects.get(key)?.length ?? 0 })),
    putObject: vi.fn(async (input) => {
      objects.set(input.key, input.contents);
    }),
  };
}

describe("COS migration target", () => {
  it("copies and verifies every manifest object without bucket listing", async () => {
    const source = createSource();
    const target = createTarget();

    await expect(copyManifestObjects({ manifest, source, target })).resolves.toMatchObject({
      objectCount: 1,
      totalBytes: contents.length,
    });
    await expect(verifyManifestObjects({ manifest, target })).resolves.toMatchObject({
      objectCount: 1,
    });
    expect(target.putObject).toHaveBeenCalledWith(
      expect.objectContaining({ acl: "private", key: "orders/order-1/scope.pdf" }),
    );
  });

  it("fails closed when COS reports a different object size", async () => {
    const target = createTarget();
    target.headObject = vi.fn().mockResolvedValue({ sizeBytes: 0 });

    await expect(
      copyManifestObjects({ manifest, source: createSource(), target }),
    ).rejects.toThrow("target_object_size_mismatch");
  });
});
