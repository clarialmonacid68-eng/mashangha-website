import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import RegisterPage from "@/app/(auth)/register/page";

vi.mock("@/lib/auth/client", () => ({
  createClient: () => ({
    auth: {
      signUp: vi.fn(),
    },
  }),
}));

describe("RegisterPage", () => {
  afterEach(() => {
    cleanup();
  });

  it("collects an email account and never asks for a phone number", () => {
    render(<RegisterPage />);

    expect(screen.getByLabelText("邮箱地址")).toHaveAttribute("type", "email");
    expect(screen.getByLabelText("设置密码")).toHaveAttribute(
      "type",
      "password",
    );
    expect(screen.queryByRole("textbox", { name: /手机|手机号/ })).toBeNull();
    expect(screen.queryByLabelText(/短信|验证码/)).toBeNull();
  });
});
