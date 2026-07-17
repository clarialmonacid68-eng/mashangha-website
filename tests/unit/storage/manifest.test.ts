import { describe, expect, it } from "vitest";

import {
  parseManifest,
  serializeManifest,
} from "@/lib/storage/rehearsal/manifest";

describe("storage rehearsal manifests", () => {
  it("serializes entries in key order with no ambient metadata", () => {
    expect(
      serializeManifest({
        objects: [
          { key: "orders/b.txt", sizeBytes: 2, sourceEtag: "etag-b" },
          { key: "orders/a.txt", sizeBytes: 1, sourceEtag: "etag-a" },
        ],
        totalBytes: 3,
      }),
    ).toBe(
      [
        '{"key":"orders/a.txt","sizeBytes":1,"sourceEtag":"etag-a"}',
        '{"key":"orders/b.txt","sizeBytes":2,"sourceEtag":"etag-b"}',
        "",
      ].join("\n"),
    );
  });

  it("rejects duplicate keys from an input manifest", () => {
    expect(() =>
      parseManifest(
        [
          '{"key":"orders/a.txt","sizeBytes":1}',
          '{"key":"orders/a.txt","sizeBytes":1}',
        ].join("\n"),
      ),
    ).toThrow("对象键重复");
  });
});
