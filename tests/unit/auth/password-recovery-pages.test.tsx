import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ForgotPasswordPage from "@/app/(auth)/forgot-password/page";
import ResetPasswordPage from "@/app/(auth)/reset-password/page";

const actionMocks = vi.hoisted(() => ({
  requestPasswordResetAction: vi.fn(),
  resetPasswordAction: vi.fn(),
}));

vi.mock("@/app/(auth)/actions", () => ({
  requestPasswordResetAction: actionMocks.requestPasswordResetAction,
  resetPasswordAction: actionMocks.resetPasswordAction,
}));

describe("password recovery pages", () => {
  afterEach(() => {
    cleanup();
    actionMocks.requestPasswordResetAction.mockReset();
    actionMocks.resetPasswordAction.mockReset();
    window.history.replaceState({}, "", "/");
  });

  it("requests password reset by email only", async () => {
    actionMocks.requestPasswordResetAction.mockResolvedValue({
      message: "如果该邮箱已注册，重置邮件将发送到绑定邮箱。",
      ok: true,
    });

    render(<ForgotPasswordPage />);

    expect(screen.getByLabelText("邮箱地址")).toBeInTheDocument();
    expect(screen.queryByText(/手机|手机号|短信|验证码/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("邮箱地址"), {
      target: { value: " customer@example.com " },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送重置邮件" }));

    await waitFor(() => {
      expect(actionMocks.requestPasswordResetAction).toHaveBeenCalledWith({
        email: "customer@example.com",
      });
      expect(
        screen.getByText("如果该邮箱已注册，重置邮件将发送到绑定邮箱。"),
      ).toBeInTheDocument();
    });
  });

  it("updates the password from an email reset session", async () => {
    const locationAssign = vi.fn();
    const originalLocation = window.location;
    window.history.replaceState({}, "", "/reset-password?token=msh_reset_test");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        assign: locationAssign,
        search: window.location.search,
      },
    });
    actionMocks.resetPasswordAction.mockResolvedValue({
      message: "密码已更新，请使用新密码登录。",
      ok: true,
      redirectTo: "/login?reset=success",
    });

    render(<ResetPasswordPage />);

    fireEvent.change(screen.getByLabelText("新密码"), {
      target: { value: "New-Password-Aa1!" },
    });
    fireEvent.change(screen.getByLabelText("确认新密码"), {
      target: { value: "New-Password-Aa1!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "更新密码" }));

    await waitFor(() => {
      expect(actionMocks.resetPasswordAction).toHaveBeenCalledWith({
        confirm: "New-Password-Aa1!",
        password: "New-Password-Aa1!",
        token: "msh_reset_test",
      });
      expect(locationAssign).toHaveBeenCalledWith("/login?reset=success");
    });

    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });
});
