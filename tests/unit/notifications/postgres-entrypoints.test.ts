import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("domestic notification entrypoints", () => {
  it("uses the recipient-scoped repository without Supabase data access", () => {
    const source = readFileSync(
      join(process.cwd(), "app/(workspace)/workspace/notifications/page.tsx"),
      "utf8",
    );

    expect(source).toContain("requireRequestActor");
    expect(source).toContain("listWorkspaceNotifications(actor.id)");
    expect(source).not.toContain("createServiceClient");
    expect(source).not.toContain("@supabase/supabase-js");
    expect(source).not.toContain('.from("notifications")');
    expect(source).not.toContain("auth.getUser");
  });
});
