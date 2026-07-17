import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runCli } from "@/scripts/run-cos-object-rehearsal";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, {
    force: true,
    recursive: true,
  })));
});

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "mshcode-cos-cli-"));
  directories.push(directory);
  return directory;
}

describe("COS object rehearsal CLI", () => {
  it("rejects a mode that is not plan, copy, or verify", async () => {
    await expect(runCli(["--mode", "production-copy"])).rejects.toThrow(
      "不支持的预演模式",
    );
  });

  it("accepts pnpm's leading argument separator before validating the mode", async () => {
    await expect(
      runCli(["--", "--mode", "production-copy"]),
    ).rejects.toThrow("不支持的预演模式");
  });

  it("rejects a report directory outside the configured local root", async () => {
    const root = await temporaryDirectory();
    const source = join(root, "source");
    await mkdir(source);
    await writeFile(join(source, "file.txt"), "contents");

    await expect(
      runCli(
        [
          "--mode",
          "plan",
          "--source-root",
          source,
          "--report-dir",
          join(tmpdir(), "outside-reports"),
        ],
        { COS_REHEARSAL_ROOT: root },
      ),
    ).rejects.toThrow("预演报告目录不安全");
  });

  it("runs local plan, copy, and verify without cloud configuration", async () => {
    const root = await temporaryDirectory();
    const source = join(root, "source");
    const target = join(root, "target");
    const reports = join(root, "reports");
    await mkdir(join(source, "orders"), { recursive: true });
    await mkdir(target);
    await writeFile(join(source, "orders", "file.txt"), "contents");
    const environment = { COS_REHEARSAL_ROOT: root };

    await expect(
      runCli(
        [
          "--mode",
          "plan",
          "--source-root",
          source,
          "--report-dir",
          reports,
        ],
        environment,
      ),
    ).resolves.toMatchObject({ mode: "plan", objectCount: 1 });

    await expect(
      runCli(
        [
          "--mode",
          "copy",
          "--source-root",
          source,
          "--target-root",
          target,
          "--report-dir",
          reports,
        ],
        environment,
      ),
    ).resolves.toMatchObject({ copied: 1, mode: "copy" });

    await expect(
      runCli(
        [
          "--mode",
          "verify",
          "--source-root",
          source,
          "--target-root",
          target,
          "--report-dir",
          reports,
        ],
        environment,
      ),
    ).resolves.toMatchObject({ mode: "verify", objectCount: 1 });

    await expect(readFile(join(reports, "manifest.jsonl"), "utf8")).resolves.toBe(
      '{"key":"orders/file.txt","sizeBytes":8}\n',
    );
  });
});
