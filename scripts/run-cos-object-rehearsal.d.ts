export type CosRehearsalSummary = {
  copied: number;
  mode: "copy" | "plan" | "verify";
  objectCount: number;
  totalBytes: number;
  unchanged: number;
};

export function runCli(
  args: string[],
  environment?: { COS_REHEARSAL_ROOT?: string },
): Promise<CosRehearsalSummary>;
