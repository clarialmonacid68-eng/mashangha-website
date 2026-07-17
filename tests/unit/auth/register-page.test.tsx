import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import RegisterPage from "@/app/(auth)/register/page";

const actionMocks = vi.hoisted(() => ({
  registerWithEmailAction: vi.fn(),
}));

vi.mock("@/app/(auth)/actions", () => ({
  registerWithEmailAction: actionMocks.registerWithEmailAction,
}));

describe("RegisterPage", () => {
  afterEach(() => {
    cleanup();
    actionMocks.registerWithEmailAction.mockReset();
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

  it("redirects to login after signup when email confirmation is required", async () => {
    const locationAssign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        assign: locationAssign,
        origin: "http://localhost:3000",
      },
    });
    actionMocks.registerWithEmailAction.mockResolvedValue({
      message: "注册成功，请先完成邮箱验证。",
      ok: true,
      redirectTo: "/login?email=new-user%40example.com&registered=1",
    });

    render(<RegisterPage />);

    fireEvent.change(screen.getByLabelText("邮箱地址"), {
      target: { value: "new-user@example.com" },
    });
    fireEvent.change(screen.getByLabelText("设置密码"), {
      target: { value: "Test-Password-Aa1!" },
    });
    fireEvent.change(screen.getByLabelText("确认密码"), {
      target: { value: "Test-Password-Aa1!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "注册" }));

    await waitFor(() => {
      expect(actionMocks.registerWithEmailAction).toHaveBeenCalledWith({
        email: "new-user@example.com",
        password: "Test-Password-Aa1!",
      });
      expect(locationAssign).toHaveBeenCalledWith(
        "/login?email=new-user%40example.com&registered=1",
      );
    });

    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });
});
