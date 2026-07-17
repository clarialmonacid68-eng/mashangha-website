import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

function sourceFiles(root: string): string[] {
  return readdirSync(root).flatMap((name) => {
    const path = join(root, name);

    if (statSync(path).isDirectory()) {
      return sourceFiles(path);
    }

    return /\.(?:ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("domestic auth cutover inventory", () => {
  it("contains no application dependency on Supabase Auth identity", () => {
    const roots = [
      join(process.cwd(), "app"),
      join(process.cwd(), "components"),
      join(process.cwd(), "lib"),
    ];

    for (const path of roots.flatMap(sourceFiles)) {
      expect(readFileSync(path, "utf8"), path).not.toMatch(
        /\.auth\.(?:exchangeCodeForSession|getUser|resetPasswordForEmail|signInWithPassword|signOut|signUp|updateUser)\(/,
      );
    }
  });
});
