import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const authenticatedEntrypoints = [
  "app/(workspace)/workspace/customer/demands/page.tsx",
  "app/(workspace)/workspace/customer/demands/new/page.tsx",
  "app/(workspace)/workspace/customer/demands/[id]/quotes/page.tsx",
  "app/(workspace)/workspace/developer/apply/page.tsx",
  "app/(workspace)/workspace/developer/demands/page.tsx",
  "app/(workspace)/workspace/developer/products/page.tsx",
  "app/(workspace)/workspace/developer/profile/page.tsx",
  "app/(workspace)/workspace/developer/quotes/page.tsx",
  "app/api/demands/route.ts",
  "app/api/demands/[id]/quotes/route.ts",
  "app/api/developers/apply/route.ts",
  "app/api/quotes/[id]/select/route.ts",
];

describe("domestic marketplace entrypoints", () => {
  it("resolves domestic actors and never reads Supabase Auth", () => {
    for (const path of authenticatedEntrypoints) {
      const source = readFileSync(join(process.cwd(), path), "utf8");

      expect(source, path).toContain("requireRequestActor");
      expect(source, path).toContain("createServiceClient");
      expect(source, path).not.toContain("auth.getUser");
      expect(source, path).not.toContain("createClient()");
    }
  });
});
