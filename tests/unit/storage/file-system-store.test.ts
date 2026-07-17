import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { FileSystemObjectStore } from "@/lib/storage/rehearsal/file-system-store";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, {
    force: true,
    recursive: true,
  })));
});

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "mshcode-cos-rehearsal-"));
  directories.push(directory);
  return directory;
}

describe("FileSystemObjectStore", () => {
  it("lists normalized relative object keys and reads their bytes", async () => {
    const root = await temporaryDirectory();
    await mkdir(join(root, "orders"));
    await writeFile(join(root, "orders", "file.txt"), "contents");
    const store = new FileSystemObjectStore(root);

    await expect(store.list()).resolves.toEqual([
      expect.objectContaining({ key: "orders/file.txt", sizeBytes: 8 }),
    ]);
    await expect(store.read("orders/file.txt")).resolves.toEqual(
      Buffer.from("contents"),
    );
  });

  it("rejects a traversal key before reading or writing", async () => {
    const store = new FileSystemObjectStore(await temporaryDirectory());

    await expect(store.read("../outside.txt")).rejects.toThrow("对象键不安全");
    await expect(store.write("../outside.txt", Buffer.from("x"))).rejects.toThrow(
      "对象键不安全",
    );
  });

  it("rejects symbolic links while listing a rehearsal root", async () => {
    const root = await temporaryDirectory();
    await symlink("/etc/hosts", join(root, "outside-link"));
    const store = new FileSystemObjectStore(root);

    await expect(store.list()).rejects.toThrow("不允许符号链接");
  });
});
