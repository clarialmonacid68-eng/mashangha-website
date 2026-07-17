import { describe, expect, it } from "vitest";

import { InMemoryObjectStore } from "@/lib/storage/rehearsal/in-memory-store";
import {
  copyManifest,
  createPlan,
  verifyManifest,
} from "@/lib/storage/rehearsal/runner";

function object(key: string, contents: string) {
  return { contents: Buffer.from(contents), key };
}

describe("storage rehearsal", () => {
  it("writes a sorted deterministic plan without mutating the target", async () => {
    const source = new InMemoryObjectStore([
      object("orders/b.txt", "b"),
      object("orders/a.txt", "a"),
    ]);
    const target = new InMemoryObjectStore();

    const plan = await createPlan(source, { prefix: "orders/" });

    expect(plan.objects.map((entry) => entry.key)).toEqual([
      "orders/a.txt",
      "orders/b.txt",
    ]);
    expect(plan.totalBytes).toBe(2);
    await expect(target.list()).resolves.toEqual([]);
  });

  it("copies only missing or size-different objects and is idempotent", async () => {
    const source = new InMemoryObjectStore([
      object("orders/a.txt", "one"),
      object("orders/b.txt", "two"),
    ]);
    const target = new InMemoryObjectStore([object("orders/a.txt", "one")]);
    const plan = await createPlan(source);

    await expect(copyManifest(source, target, plan)).resolves.toEqual({
      copied: 1,
      unchanged: 1,
    });
    await expect(copyManifest(source, target, plan)).resolves.toEqual({
      copied: 0,
      unchanged: 2,
    });
  });

  it("fails verification when a planned target object is missing", async () => {
    const source = new InMemoryObjectStore([object("orders/a.txt", "source")]);
    const target = new InMemoryObjectStore();

    await expect(
      verifyManifest(source, target, await createPlan(source)),
    ).rejects.toThrow("对象缺失");
  });

  it("fails verification when a sampled SHA-256 differs", async () => {
    const source = new InMemoryObjectStore([object("orders/a.txt", "source")]);
    const target = new InMemoryObjectStore([object("orders/a.txt", "target")]);

    await expect(
      verifyManifest(source, target, await createPlan(source)),
    ).rejects.toThrow("对象摘要不一致");
  });
});
