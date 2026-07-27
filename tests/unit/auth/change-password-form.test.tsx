import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChangePasswordForm } from "@/components/auth/change-password-form";

const actionMocks = vi.hoisted(() => ({
  changePasswordAction: vi.fn(),
}));

vi.mock("@/app/(auth)/actions", () => ({
  changePasswordAction: actionMocks.changePasswordAction,
}));

describe("ChangePasswordForm", () => {
  afterEach(() => {
    cleanup();
    actionMocks.changePasswordAction.mockReset();
  });

  it("rejects mismatched new passwords before calling the server action", async () => {
    render(<ChangePasswordForm />);

    fireEvent.change(screen.getByLabelText("当前密码"), {
      target: { value: "Current-Password-Aa1!" },
    });
    fireEvent.change(screen.getByLabelText("新密码"), {
      target: { value: "New-Password-Aa1!" },
    });
    fireEvent.change(screen.getByLabelText("确认新密码"), {
      target: { value: "Different-Password-Aa1!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "更新登录密码" }));

    expect(
      await screen.findByText("两次输入的新密码不一致。"),
    ).toBeInTheDocument();
    expect(actionMocks.changePasswordAction).not.toHaveBeenCalled();
  });

  it("submits all password fields and redirects after a successful update", async () => {
    const locationAssign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign: locationAssign },
    });
    actionMocks.changePasswordAction.mockResolvedValue({
      message: "密码已更新，请使用新密码重新登录。",
      ok: true,
      redirectTo: "/login?password=changed",
    });

    render(<ChangePasswordForm />);

    fireEvent.change(screen.getByLabelText("当前密码"), {
      target: { value: "Current-Password-Aa1!" },
    });
    fireEvent.change(screen.getByLabelText("新密码"), {
      target: { value: "New-Password-Aa1!" },
    });
    fireEvent.change(screen.getByLabelText("确认新密码"), {
      target: { value: "New-Password-Aa1!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "更新登录密码" }));

    await waitFor(() => {
      expect(actionMocks.changePasswordAction).toHaveBeenCalledWith({
        confirm: "New-Password-Aa1!",
        currentPassword: "Current-Password-Aa1!",
        newPassword: "New-Password-Aa1!",
      });
      expect(locationAssign).toHaveBeenCalledWith("/login?password=changed");
    });

    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("shows a pending state while the password update is in flight", async () => {
    let resolveAction: ((value: {
      message: string;
      ok: boolean;
      redirectTo?: string;
    }) => void) | undefined;
    actionMocks.changePasswordAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAction = resolve;
        }),
    );

    render(<ChangePasswordForm />);

    fireEvent.change(screen.getByLabelText("当前密码"), {
      target: { value: "Current-Password-Aa1!" },
    });
    fireEvent.change(screen.getByLabelText("新密码"), {
      target: { value: "New-Password-Aa1!" },
    });
    fireEvent.change(screen.getByLabelText("确认新密码"), {
      target: { value: "New-Password-Aa1!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "更新登录密码" }));

    expect(screen.getByRole("button", { name: "正在更新..." })).toBeDisabled();

    resolveAction?.({ message: "完成", ok: false });
    await screen.findByText("完成");
  });
});
