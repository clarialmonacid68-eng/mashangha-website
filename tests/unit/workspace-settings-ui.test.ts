import { existsSync, readFileSync } from "node:fs";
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

  it("uses domestic auth as the only settings identity source", () => {
    const source = readFileSync(
      join(process.cwd(), "app/(workspace)/workspace/settings/page.tsx"),
      "utf8",
    );

    expect(source).toContain("requireRequestActor");
    expect(source).not.toContain("Supabase 过渡路径");
    expect(source).not.toContain("auth.getUser");
    expect(
      existsSync(join(process.cwd(), "lib/domain/settings/queries.ts")),
    ).toBe(false);
  });

  it("offers a signed-in password change dialog with an all-session sign-out notice", () => {
    const settingsSource = readFileSync(
      join(process.cwd(), "app/(workspace)/workspace/settings/page.tsx"),
      "utf8",
    );
    const formSource = readFileSync(
      join(process.cwd(), "components/auth/change-password-form.tsx"),
      "utf8",
    );

    expect(settingsSource).toContain("ChangePasswordForm");
    expect(formSource).toContain("登录安全");
    expect(formSource).toContain("修改后将退出所有设备");
    expect(formSource).toContain('role="dialog"');
    expect(formSource).toContain("更新登录密码");
  });
});
