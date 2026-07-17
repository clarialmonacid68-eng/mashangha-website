export type RehearsalObject = {
  etag?: string;
  key: string;
  sizeBytes: number;
};

export type RehearsalObjectStore = {
  list(prefix?: string): Promise<RehearsalObject[]>;
  read(key: string): Promise<Buffer>;
  stat(key: string): Promise<RehearsalObject | null>;
  write(key: string, contents: Buffer): Promise<void>;
};

export type RehearsalManifestEntry = {
  key: string;
  sizeBytes: number;
  sourceEtag?: string;
};

export type RehearsalPlan = {
  objects: RehearsalManifestEntry[];
  totalBytes: number;
};
