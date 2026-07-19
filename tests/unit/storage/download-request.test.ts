import { describe, expect, it } from "vitest";

import { parseManagedDownloadRequest } from "@/lib/storage/download-request";

describe("managed download request", () => {
  it("accepts a known object kind and its server resource identifier", () => {
    expect(
      parseManagedDownloadRequest({
        kind: "dispute_evidence",
        resourceId: "dispute-1",
        storagePath: "disputes/dispute-1/evidence.png",
      }),
    ).toEqual({
      kind: "dispute_evidence",
      resourceId: "dispute-1",
      storagePath: "disputes/dispute-1/evidence.png",
    });
  });

  it("rejects unknown kinds and missing fields before any signer is called", () => {
    expect(() => parseManagedDownloadRequest({ kind: "other" })).toThrow(
      "下载请求不合法",
    );
    expect(() =>
      parseManagedDownloadRequest({
        kind: "avatar",
        resourceId: "user-1",
        storagePath: "",
      }),
    ).toThrow("下载请求不合法");
  });
});
