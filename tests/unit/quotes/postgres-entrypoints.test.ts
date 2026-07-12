import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const entrypoints = [
  "app/(marketing)/demands/page.tsx",
  "app/(marketing)/demands/[id]/page.tsx",
  "app/(workspace)/workspace/customer/demands/page.tsx",
  "app/(workspace)/workspace/customer/demands/[id]/quotes/page.tsx",
  "app/(workspace)/workspace/developer/demands/page.tsx",
  "app/(workspace)/workspace/developer/quotes/page.tsx",
  "app/api/demands/route.ts",
  "app/api/demands/[id]/quotes/route.ts",
  "app/api/quotes/[id]/select/route.ts",
];

describe("demand and quote PostgreSQL entrypoint boundary", () => {
  it.each(entrypoints)("keeps %s free of runtime Supabase data access", (file) => {
    const source = readFileSync(path.join(process.cwd(), file), "utf8");
    for (const forbidden of ["createClient", "createServiceClient", "@supabase/supabase-js", ".from(", ".rpc("]) {
      expect(source, `${file}:${forbidden}`).not.toContain(forbidden);
    }
  });
});
