import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("workspace entry page", () => {
  it("redirects the workspace root to the default workspace page", () => {
    const source = readFileSync(
      join(process.cwd(), "app/(workspace)/workspace/page.tsx"),
      "utf8",
    );

    expect(source).toContain('redirect("/workspace/settings")');
  });
});
