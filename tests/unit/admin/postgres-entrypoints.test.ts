import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const coreEntrypoints = [
  "app/admin/users/page.tsx",
  "app/admin/users/[id]/page.tsx",
  "app/admin/risk/page.tsx",
  "app/admin/audit/page.tsx",
  "lib/security/audit.ts",
];

describe("PostgreSQL admin entrypoints", () => {
  it.each(coreEntrypoints)(
    "keeps %s behind backend-neutral admin services",
    (file) => {
      const source = readFileSync(join(process.cwd(), file), "utf8");

      expect(source, file).toContain("requireAdmin");
      expect(source, file).toContain("@/lib/domain/admin/");
      for (const forbidden of [
        "createServiceClient",
        "@supabase/supabase-js",
        ".from(",
        ".rpc(",
      ]) {
        expect(source, `${file}:${forbidden}`).not.toContain(forbidden);
      }
    },
  );
});
