import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import RegisterPage from "@/app/(auth)/register/page";

const signUpMock = vi.fn();

vi.mock("@/lib/auth/client", () => ({
  createClient: () => ({
    auth: {
      signUp: signUpMock,
    },
  }),
}));

describe("RegisterPage", () => {
  afterEach(() => {
    cleanup();
    signUpMock.mockReset();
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
    signUpMock.mockResolvedValue({ data: { session: null }, error: null });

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
      expect(signUpMock).toHaveBeenCalledWith({
        email: "new-user@example.com",
        password: "Test-Password-Aa1!",
        options: {
          emailRedirectTo: "http://localhost:3000/auth/callback",
        },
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
