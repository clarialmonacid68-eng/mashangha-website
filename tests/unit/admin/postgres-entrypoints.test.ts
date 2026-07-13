import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const entrypoints = [
  { file: "app/admin/users/page.tsx", required: ["@/lib/domain/admin/"] },
  { file: "app/admin/users/[id]/page.tsx", required: ["@/lib/domain/admin/"] },
  { file: "app/admin/risk/page.tsx", required: ["@/lib/domain/admin/"] },
  { file: "app/admin/audit/page.tsx", required: ["@/lib/domain/admin/"] },
  { file: "lib/security/audit.ts", required: ["@/lib/domain/admin/"] },
  { file: "app/admin/demands/page.tsx", required: ["@/lib/domain/demands/service"] },
  {
    file: "app/admin/developers/page.tsx",
    required: [
      "@/lib/domain/admin/repository",
      "@/lib/domain/developers/service",
    ],
  },
  {
    file: "app/admin/orders/page.tsx",
    required: [
      "@/lib/domain/orders/governance",
      "@/lib/domain/orders/queries",
      "@/lib/domain/refunds/service",
    ],
  },
];

describe("PostgreSQL admin entrypoints", () => {
  it.each(entrypoints)(
    "keeps $file behind backend-neutral admin services",
    ({ file, required }) => {
      const source = readFileSync(join(process.cwd(), file), "utf8");

      expect(source, file).toContain("requireAdmin");
      for (const dependency of required) {
        expect(source, file).toContain(dependency);
      }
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
