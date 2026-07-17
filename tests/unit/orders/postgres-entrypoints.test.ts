import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const directEntrypoints = [
  "app/(workspace)/workspace/orders/page.tsx",
  "app/api/orders/[id]/messages/route.ts",
  "app/api/orders/[id]/deliveries/route.ts",
  "app/api/orders/[id]/accept/route.ts",
  "app/api/orders/[id]/reject-delivery/route.ts",
];

describe("order PostgreSQL entrypoint boundary", () => {
  it.each(directEntrypoints)("keeps %s free of runtime Supabase access", (file) => {
    const source = readFileSync(path.join(process.cwd(), file), "utf8");
    for (const forbidden of ["createServiceClient", "@supabase/supabase-js", ".from(", ".rpc("]) expect(source, `${file}:${forbidden}`).not.toContain(forbidden);
  });
  it("routes order detail collaboration through the repository service", () => {
    const source = readFileSync(path.join(process.cwd(), "app/(workspace)/workspace/orders/[id]/page.tsx"), "utf8");
    expect(source).toContain("@/lib/domain/orders/collaboration");
    expect(source).toContain("@/lib/domain/orders/queries");
  });
});
