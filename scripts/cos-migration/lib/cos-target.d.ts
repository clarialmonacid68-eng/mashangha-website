export type ManagedObjectManifestEntry = {
  contentType: string | null;
  key: string;
  sha256: string;
  sizeBytes: number;
  sourceBucket: string;
};

export type SourceObjectReader = {
  readObject(sourceBucket: string, key: string): Promise<Buffer>;
};

export type CosTargetClient = {
  getObject(key: string): Promise<Buffer>;
  headObject(key: string): Promise<{ sizeBytes: number }>;
  putObject(input: {
    acl: "private";
    contentType: string | null;
    contents: Buffer;
    key: string;
  }): Promise<void>;
};

export function copyManifestObjects(input: {
  manifest: ManagedObjectManifestEntry[];
  source: SourceObjectReader;
  target: CosTargetClient;
}): Promise<{ objectCount: number; totalBytes: number }>;

export function verifyManifestObjects(input: {
  manifest: ManagedObjectManifestEntry[];
  target: Pick<CosTargetClient, "getObject">;
}): Promise<{ objectCount: number; totalBytes: number }>;
