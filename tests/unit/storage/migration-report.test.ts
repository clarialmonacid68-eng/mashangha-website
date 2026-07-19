import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  prepareMigrationReport,
  writeMigrationReport,
} from "@/scripts/cos-migration/lib/migration-report";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { force: true, recursive: true }),
    ),
  );
});

async function reportDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "mshcode-migration-report-"));
  directories.push(directory);
  await writeFile(join(directory, "manifest.jsonl"), "{}\n", { mode: 0o600 });
  return directory;
}

describe("COS migration reports", () => {
  it("creates private, immutable copy evidence beside the manifest", async () => {
    const directory = await reportDirectory();
    const manifestPath = join(directory, "manifest.jsonl");

    await prepareMigrationReport({
      manifestPath,
      name: "copy-started.json",
      targetBucket: "mshcode-private",
    });
    await writeMigrationReport({
      manifestPath,
      name: "copy-summary.json",
      summary: { objectCount: 4, totalBytes: 128 },
      targetBucket: "mshcode-private",
    });

    const report = JSON.parse(
      await readFile(join(directory, "copy-summary.json"), "utf8"),
    );
    expect(report).toMatchObject({
      failedKeys: [],
      objectCount: 4,
      targetBucket: "mshcode-private",
      totalBytes: 128,
    });
    expect((await stat(join(directory, "copy-summary.json"))).mode & 0o777).toBe(
      0o600,
    );
    await expect(
      prepareMigrationReport({
        manifestPath,
        name: "copy-started.json",
        targetBucket: "mshcode-private",
      }),
    ).rejects.toThrow("migration_report_already_exists");
  });

  it("rejects a report directory that is readable by group or others", async () => {
    const directory = await reportDirectory();
    await writeFile(join(directory, "shared"), "x", { mode: 0o600 });
    await import("node:fs/promises").then(({ chmod }) => chmod(directory, 0o755));

    await expect(
      prepareMigrationReport({
        manifestPath: join(directory, "manifest.jsonl"),
        name: "copy-started.json",
        targetBucket: "mshcode-private",
      }),
    ).rejects.toThrow("migration_report_directory_insecure");
  });
});
