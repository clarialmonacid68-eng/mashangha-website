import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const participantEntrypoints = [
  "app/api/orders/[id]/disputes/route.ts",
  "app/(workspace)/workspace/disputes/[id]/page.tsx",
];
const adminEntrypoint = "app/admin/disputes/page.tsx";

describe("PostgreSQL dispute entrypoints", () => {
  it("uses backend-neutral participant services", () => {
    for (const path of participantEntrypoints) {
      const source = readFileSync(join(process.cwd(), path), "utf8");
      expect(source, path).toContain("requireRequestActor");
      expect(source, path).toContain("@/lib/domain/disputes/service");
      expect(source, path).not.toContain("createServiceClient");
      expect(source, path).not.toContain(".from(");
      expect(source, path).not.toContain(".rpc(");
    }
  });

  it("uses backend-neutral admin list and ruling services", () => {
    const source = readFileSync(join(process.cwd(), adminEntrypoint), "utf8");
    expect(source).toContain("requireAdmin");
    expect(source).toContain("listAdminDisputes");
    expect(source).toContain("resolveDisputeByDecision");
    expect(source).not.toContain("createServiceClient");
    expect(source).not.toContain("@/lib/domain/admin/queries");
    expect(source).not.toContain(".from(");
    expect(source).not.toContain(".rpc(");
  });
});
