import {
  lstat,
  mkdir,
  readdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { posix } from "node:path";

import type {
  RehearsalObject,
  RehearsalObjectStore,
} from "@/lib/storage/rehearsal/types";

function objectKeyFromPath(root: string, path: string) {
  return relative(root, path).split(sep).join("/");
}

export class FileSystemObjectStore implements RehearsalObjectStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private async assertRegularFile(path: string) {
    let details;
    try {
      details = await lstat(path);
    } catch {
      throw new Error("对象缺失");
    }

    if (details.isSymbolicLink()) {
      throw new Error("不允许符号链接");
    }

    if (!details.isFile()) {
      throw new Error("对象不是普通文件");
    }
  }

  private async assertSafeDirectory(path: string) {
    const details = await lstat(path);
    if (details.isSymbolicLink()) {
      throw new Error("不允许符号链接");
    }
    if (!details.isDirectory()) {
      throw new Error("预演目录不合法");
    }
  }

  private resolveKey(key: string) {
    const normalized = posix.normalize(key);
    if (
      !key ||
      key.includes("\\") ||
      posix.isAbsolute(key) ||
      normalized === "." ||
      normalized === ".." ||
      normalized.startsWith("../")
    ) {
      throw new Error("对象键不安全");
    }

    const path = resolve(this.root, ...normalized.split("/"));
    const pathRelativeToRoot = relative(this.root, path);
    if (
      pathRelativeToRoot === "" ||
      pathRelativeToRoot === ".." ||
      pathRelativeToRoot.startsWith(`..${sep}`)
    ) {
      throw new Error("对象键不安全");
    }

    return path;
  }

  private async ensureSafeParentDirectory(path: string) {
    await mkdir(this.root, { mode: 0o700, recursive: true });
    await this.assertSafeDirectory(this.root);

    const parent = dirname(path);
    const segments = relative(this.root, parent).split(sep).filter(Boolean);
    let current = this.root;
    for (const segment of segments) {
      current = resolve(current, segment);
      await mkdir(current, { mode: 0o700, recursive: true });
      await this.assertSafeDirectory(current);
    }
  }

  async list(prefix = ""): Promise<RehearsalObject[]> {
    const normalizedPrefix = prefix ? this.resolveKey(prefix) : this.root;
    await this.assertSafeDirectory(normalizedPrefix);
    const objects: RehearsalObject[] = [];

    const walk = async (directory: string): Promise<void> => {
      const entries = await readdir(directory, { withFileTypes: true });
      entries.sort((left, right) => left.name.localeCompare(right.name));

      for (const entry of entries) {
        const path = resolve(directory, entry.name);
        if (entry.isSymbolicLink()) {
          throw new Error("不允许符号链接");
        }
        if (entry.isDirectory()) {
          await walk(path);
          continue;
        }
        if (!entry.isFile()) {
          throw new Error("对象不是普通文件");
        }

        const details = await stat(path);
        objects.push({
          key: objectKeyFromPath(this.root, path),
          sizeBytes: details.size,
        });
      }
    };

    await walk(normalizedPrefix);
    return objects.sort((left, right) => left.key.localeCompare(right.key));
  }

  async read(key: string): Promise<Buffer> {
    const path = this.resolveKey(key);
    await this.assertRegularFile(path);
    return readFile(path);
  }

  async stat(key: string): Promise<RehearsalObject | null> {
    const path = this.resolveKey(key);
    try {
      await this.assertRegularFile(path);
    } catch (error) {
      if (error instanceof Error && error.message === "对象缺失") {
        return null;
      }
      throw error;
    }

    const details = await stat(path);
    return { key, sizeBytes: details.size };
  }

  async write(key: string, contents: Buffer): Promise<void> {
    const path = this.resolveKey(key);
    await this.ensureSafeParentDirectory(path);

    try {
      const details = await lstat(path);
      if (details.isSymbolicLink()) {
        throw new Error("不允许符号链接");
      }
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "ENOENT") {
        if (error instanceof Error && error.message === "不允许符号链接") {
          throw error;
        }
      }
    }

    await writeFile(path, contents, { mode: 0o600 });
  }
}
