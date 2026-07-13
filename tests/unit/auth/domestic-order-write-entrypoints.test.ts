import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const authenticatedEntrypoints = [
  "app/(workspace)/workspace/orders/[id]/page.tsx",
  "app/api/files/download/route.ts",
  "app/api/files/sign/route.ts",
  "app/api/orders/[id]/accept/route.ts",
  "app/api/orders/[id]/deliveries/route.ts",
  "app/api/orders/[id]/disputes/route.ts",
  "app/api/orders/[id]/messages/route.ts",
  "app/api/orders/[id]/reject-delivery/route.ts",
];

const repositoryWriteEntrypoints = new Set([
  "app/(workspace)/workspace/orders/[id]/page.tsx",
  "app/api/files/download/route.ts",
  "app/api/files/sign/route.ts",
  "app/api/orders/[id]/accept/route.ts",
  "app/api/orders/[id]/deliveries/route.ts",
  "app/api/orders/[id]/messages/route.ts",
  "app/api/orders/[id]/reject-delivery/route.ts",
  "app/api/orders/[id]/disputes/route.ts",
]);

const directRepositoryWriteEntrypoints = new Set([
  "app/(workspace)/workspace/orders/[id]/page.tsx",
  "app/api/files/download/route.ts",
  "app/api/files/sign/route.ts",
  "app/api/orders/[id]/accept/route.ts",
  "app/api/orders/[id]/deliveries/route.ts",
  "app/api/orders/[id]/messages/route.ts",
  "app/api/orders/[id]/reject-delivery/route.ts",
  "app/api/orders/[id]/disputes/route.ts",
]);

describe("domestic order write entrypoints", () => {
  it("resolves domestic actors and never creates a user-scoped Supabase client", () => {
    for (const path of authenticatedEntrypoints) {
      const source = readFileSync(join(process.cwd(), path), "utf8");

      expect(source, path).toContain("requireRequestActor");
      if (repositoryWriteEntrypoints.has(path)) {
        expect(source, path).toMatch(/@\/lib\/domain\/(orders\/(collaboration|files)|disputes\/service)/);
      } else {
        expect(source, path).toContain("createServiceClient");
      }
      if (directRepositoryWriteEntrypoints.has(path)) {
        expect(source, path).not.toContain("createServiceClient");
      }
      expect(source, path).not.toContain("auth.getUser");
      expect(source, path).not.toContain("createClient()");
    }
  });
});
