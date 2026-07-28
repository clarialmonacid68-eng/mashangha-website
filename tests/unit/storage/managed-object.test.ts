import { describe, expect, it } from "vitest";

import {
  assertManagedObjectKey,
  storageBucketForKind,
} from "@/lib/storage/managed-object";

describe("managed storage objects", () => {
  it("accepts each owned object under its canonical prefix", () => {
    expect(() =>
      assertManagedObjectKey("order_attachment", "orders/order-1/scope.pdf"),
    ).not.toThrow();
    expect(() =>
      assertManagedObjectKey("demand_attachment", "demands/demand-1/brief.pdf"),
    ).not.toThrow();
    expect(() =>
      assertManagedObjectKey("dispute_evidence", "disputes/dispute-1/photo.png"),
    ).not.toThrow();
    expect(() =>
      assertManagedObjectKey("avatar", "avatars/user-1/avatar.png"),
    ).not.toThrow();
  });

  it("rejects cross-kind and traversal keys", () => {
    expect(() =>
      assertManagedObjectKey("avatar", "orders/order-1/scope.pdf"),
    ).toThrow("受管对象键不合法");
    expect(() =>
      assertManagedObjectKey("order_attachment", "orders/../secret.pdf"),
    ).toThrow("受管对象键不合法");
  });

  it("uses the legacy order bucket and requires named buckets for other kinds", () => {
    expect(storageBucketForKind("order_attachment", {})).toBe("order-files");
    expect(() => storageBucketForKind("avatar", {})).toThrow(
      "storage_bucket_missing:avatar",
    );
    expect(
      storageBucketForKind("avatar", {
        SUPABASE_STORAGE_AVATAR_BUCKET: "profile-avatars",
      }),
    ).toBe("profile-avatars");
  });
});
