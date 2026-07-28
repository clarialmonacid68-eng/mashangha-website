import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  runSourceInventory,
  type SourceStorageClient,
} from "@/scripts/cos-migration/lib/source-inventory";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "mshcode-source-inventory-"));
  directories.push(directory);
  return directory;
}

function createSource(overrides: Partial<SourceStorageClient> = {}): SourceStorageClient {
  const orderKey = "orders/order-1/scope.pdf";
  const avatarKey = "avatars/user-1/avatar.png";
  const sizeOf = (bucket: string, key: string) =>
    Buffer.byteLength(`${bucket}:${key}`);

  return {
    listBuckets: async () => ["order-files", "avatars"],
    listObjects: async (bucket) =>
      bucket === "order-files"
        ? [{ contentType: "application/pdf", key: orderKey, sizeBytes: sizeOf(bucket, orderKey) }]
        : [{ contentType: "image/png", key: avatarKey, sizeBytes: sizeOf(bucket, avatarKey) }],
    readObject: async (bucket, key) => Buffer.from(`${bucket}:${key}`),
    ...overrides,
  };
}

describe("source storage inventory", () => {
  it("writes a private deterministic manifest for every source bucket", async () => {
    const root = await temporaryDirectory();
    const reportDirectory = join(root, "reports", "report");

    const summary = await runSourceInventory({
      reportDirectory,
      source: createSource(),
    });

    expect(summary).toMatchObject({
      bucketCount: 2,
      bucketSummaries: [
        { name: "avatars", objectCount: 1 },
        { name: "order-files", objectCount: 1 },
      ],
      objectCount: 2,
      toolVersion: "mshcode-cos-migration/1",
    });
    expect(summary.totalBytes).toBeGreaterThan(0);
    await expect(readFile(join(reportDirectory, "manifest.jsonl"), "utf8")).resolves.toContain(
      '"sourceBucket":"order-files"',
    );
    expect((await stat(join(reportDirectory, "manifest.jsonl"))).mode & 0o777).toBe(0o600);
    expect((await stat(reportDirectory)).mode & 0o777).toBe(0o700);
  });

  it("fails closed when separate source buckets contain the same object key", async () => {
    const root = await temporaryDirectory();

    await expect(
      runSourceInventory({
        reportDirectory: join(root, "report"),
        source: createSource({
          listObjects: async (bucket) => [
            {
              contentType: "application/pdf",
              key: "shared/file.pdf",
              sizeBytes: Buffer.byteLength(`${bucket}:shared/file.pdf`),
            },
          ],
        }),
      }),
    ).rejects.toThrow("source_object_key_collision");
  });
});
