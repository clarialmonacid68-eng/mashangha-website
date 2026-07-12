import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const domesticReadEntrypoints = [
  "app/(workspace)/workspace/orders/page.tsx",
  "app/(workspace)/workspace/orders/[id]/page.tsx",
  "app/(workspace)/workspace/notifications/page.tsx",
  "app/(workspace)/workspace/purchases/page.tsx",
  "app/(workspace)/workspace/disputes/[id]/page.tsx",
];

const repositoryReadEntrypoints = new Set([
  "app/(workspace)/workspace/orders/page.tsx",
  "app/(workspace)/workspace/orders/[id]/page.tsx",
]);

describe("domestic order read entrypoints", () => {
  it("uses domestic request actors and service-side reads", () => {
    for (const path of domesticReadEntrypoints) {
      const source = readFileSync(join(process.cwd(), path), "utf8");

      expect(source, path).toContain("requireRequestActor");
      if (repositoryReadEntrypoints.has(path)) {
        expect(source, path).toContain("@/lib/domain/orders/queries");
      } else {
        expect(source, path).toContain("createServiceClient");
      }
      if (path === "app/(workspace)/workspace/orders/page.tsx") {
        expect(source, path).not.toContain("createServiceClient");
      }
      expect(source, path).not.toContain("auth.getUser");
    }
  });
});
