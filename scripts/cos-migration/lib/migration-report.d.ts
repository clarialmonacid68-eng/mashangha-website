export function prepareMigrationReport(input: {
  manifestPath: string;
  name: string;
  targetBucket: string;
}): Promise<void>;

export function writeMigrationReport(input: {
  manifestPath: string;
  name: string;
  summary: { objectCount: number; totalBytes: number };
  targetBucket: string;
}): Promise<void>;
