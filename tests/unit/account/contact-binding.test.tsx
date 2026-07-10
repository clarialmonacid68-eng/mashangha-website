import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ContactBinding } from "@/components/account/contact-binding";

describe("ContactBinding", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps account recovery email-only and does not collect phone numbers", () => {
    render(<ContactBinding email="customer@example.com" />);

    expect(screen.getByText("登录邮箱")).toBeInTheDocument();
    expect(screen.queryByText(/手机|手机号|短信|验证码/)).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /手机|手机号/ })).toBeNull();
  });

  it("does not offer a legacy Supabase email binding form", () => {
    render(<ContactBinding />);

    expect(
      screen.getByText("当前账号未绑定邮箱，请联系平台管理员核验后处理。"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
