import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = process.cwd();
const entrypoints = [
  "app/(marketing)/developers/page.tsx",
  "app/(marketing)/developers/[id]/page.tsx",
  "app/(workspace)/workspace/developer/apply/page.tsx",
  "app/(workspace)/workspace/developer/profile/page.tsx",
  "app/api/developers/apply/route.ts",
];

describe("developer PostgreSQL entrypoint boundary", () => {
  it.each(entrypoints)("keeps %s free of runtime Supabase data access", (file) => {
    const source = readFileSync(path.join(root, file), "utf8");

    for (const forbidden of [
      "createClient",
      "createServiceClient",
      "@supabase/supabase-js",
      ".from(",
      ".rpc(",
    ]) {
      expect(source, `${file}:${forbidden}`).not.toContain(forbidden);
    }
  });
});
