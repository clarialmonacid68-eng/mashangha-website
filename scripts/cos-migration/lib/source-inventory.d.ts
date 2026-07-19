export type SourceStorageObject = {
  contentType?: string | null;
  key: string;
  sizeBytes: number;
};

export type SourceStorageClient = {
  listBuckets(): Promise<string[]>;
  listObjects(bucket: string): Promise<SourceStorageObject[]>;
  readObject(bucket: string, key: string): Promise<Buffer>;
};

export type SourceInventorySummary = {
  bucketCount: number;
  buckets: string[];
  manifestSha256: string;
  objectCount: number;
  startedAt: string;
  totalBytes: number;
};

export function sha256(contents: Buffer | string): string;
export function runSourceInventory(input: {
  reportDirectory: string;
  source: SourceStorageClient;
}): Promise<SourceInventorySummary>;
