import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ForgotPasswordPage from "@/app/(auth)/forgot-password/page";
import ResetPasswordPage from "@/app/(auth)/reset-password/page";

const resetPasswordForEmailMock = vi.fn();
const updateUserMock = vi.fn();

vi.mock("@/lib/auth/client", () => ({
  createClient: () => ({
    auth: {
      resetPasswordForEmail: resetPasswordForEmailMock,
      updateUser: updateUserMock,
    },
  }),
}));

describe("password recovery pages", () => {
  afterEach(() => {
    cleanup();
    resetPasswordForEmailMock.mockReset();
    updateUserMock.mockReset();
  });

  it("requests password reset by email only", async () => {
    resetPasswordForEmailMock.mockResolvedValue({ error: null });

    render(<ForgotPasswordPage />);

    expect(screen.getByLabelText("邮箱地址")).toBeInTheDocument();
    expect(screen.queryByText(/手机|手机号|短信|验证码/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("邮箱地址"), {
      target: { value: " customer@example.com " },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送重置邮件" }));

    await waitFor(() => {
      expect(resetPasswordForEmailMock).toHaveBeenCalledWith(
        "customer@example.com",
        {
          redirectTo: "http://localhost:3000/auth/callback?next=/reset-password",
        },
      );
      expect(
        screen.getByText("重置邮件已发送，请前往绑定邮箱继续。"),
      ).toBeInTheDocument();
    });
  });

  it("updates the password from an email reset session", async () => {
    const locationAssign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign: locationAssign },
    });
    updateUserMock.mockResolvedValue({ error: null });

    render(<ResetPasswordPage />);

    fireEvent.change(screen.getByLabelText("新密码"), {
      target: { value: "New-Password-Aa1!" },
    });
    fireEvent.change(screen.getByLabelText("确认新密码"), {
      target: { value: "New-Password-Aa1!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "更新密码" }));

    await waitFor(() => {
      expect(updateUserMock).toHaveBeenCalledWith({
        password: "New-Password-Aa1!",
      });
      expect(locationAssign).toHaveBeenCalledWith("/login?reset=success");
    });

    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });
});
