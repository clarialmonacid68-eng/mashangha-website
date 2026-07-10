import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

function source(path: string) {
  return readFileSync(join(process.cwd(), path), "utf8");
}

describe("domestic auth global entrypoints", () => {
  it("uses the request actor in the marketing layout", () => {
    const layout = source("app/(marketing)/layout.tsx");

    expect(layout).toContain("getRequestActor");
    expect(layout).not.toContain("auth.getUser");
  });

  it("uses domestic logout in site and workspace actions", () => {
    expect(source("app/actions/auth.ts")).toContain("signOutDomesticAction");
    expect(source("components/workspace/workspace-shell.tsx")).not.toContain(
      "auth.signOut",
    );
  });

  it("removes Supabase Auth fallback from workspace identity pages", () => {
    for (const path of [
      "app/(workspace)/workspace/layout.tsx",
      "app/(workspace)/workspace/settings/page.tsx",
    ]) {
      const value = source(path);

      expect(value).toContain("requireRequestActor");
      expect(value).not.toContain("auth.getUser");
    }
  });
});
