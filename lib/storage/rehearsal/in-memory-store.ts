import { createHash } from "node:crypto";

import type {
  RehearsalObject,
  RehearsalObjectStore,
} from "@/lib/storage/rehearsal/types";

type InMemoryObject = {
  contents: Buffer;
  key: string;
};

function etag(contents: Buffer) {
  return createHash("sha256").update(contents).digest("hex");
}

export class InMemoryObjectStore implements RehearsalObjectStore {
  private readonly objects = new Map<string, Buffer>();

  constructor(initial: InMemoryObject[] = []) {
    for (const object of initial) {
      if (this.objects.has(object.key)) {
        throw new Error("对象键重复");
      }

      this.objects.set(object.key, Buffer.from(object.contents));
    }
  }

  async list(prefix = ""): Promise<RehearsalObject[]> {
    return [...this.objects.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, contents]) => ({
        etag: etag(contents),
        key,
        sizeBytes: contents.byteLength,
      }))
      .sort((left, right) => left.key.localeCompare(right.key));
  }

  async read(key: string): Promise<Buffer> {
    const contents = this.objects.get(key);
    if (!contents) {
      throw new Error("对象缺失");
    }

    return Buffer.from(contents);
  }

  async stat(key: string): Promise<RehearsalObject | null> {
    const contents = this.objects.get(key);
    if (!contents) {
      return null;
    }

    return {
      etag: etag(contents),
      key,
      sizeBytes: contents.byteLength,
    };
  }

  async write(key: string, contents: Buffer): Promise<void> {
    this.objects.set(key, Buffer.from(contents));
  }
}
