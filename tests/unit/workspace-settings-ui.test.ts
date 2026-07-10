import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("workspace settings identity UI", () => {
  it("separates the active workspace from developer certification status", () => {
    const source = readFileSync(
      join(process.cwd(), "app/(workspace)/workspace/settings/page.tsx"),
      "utf8",
    );

    expect(source).toContain("当前工作台");
    expect(source).toContain("开发者认证状态");
    expect(source).toContain("审核通过后才可切换开发者工作台");
    expect(source).not.toContain("提交申请后可切换开发者工作台");
  });

  it("recognizes the domestic auth session before falling back to Supabase", () => {
    const source = readFileSync(
      join(process.cwd(), "app/(workspace)/workspace/settings/page.tsx"),
      "utf8",
    );

    expect(source).toContain("getCurrentDomesticUser");
    expect(source).toContain("国内 Auth 会话已识别");
    expect(source).toContain("Supabase 过渡路径");
  });
});
