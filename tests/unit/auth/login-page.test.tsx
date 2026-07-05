import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import LoginPage from "@/app/(auth)/login/page";

const signInWithPasswordMock = vi.fn();

vi.mock("@/lib/auth/client", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: signInWithPasswordMock,
    },
  }),
}));

describe("LoginPage", () => {
  afterEach(() => {
    cleanup();
    signInWithPasswordMock.mockReset();
    window.history.replaceState({}, "", "/");
  });

  it("redirects to a safe next path after password login", async () => {
    const locationAssign = vi.fn();
    const originalLocation = window.location;
    window.history.replaceState(
      {},
      "",
      "/login?next=%2Fworkspace%2Fcustomer%2Fdemands%2Fnew%3Ftype%3Ddigital_employee",
    );
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign: locationAssign, search: window.location.search },
    });
    signInWithPasswordMock.mockResolvedValue({ error: null });

    try {
      render(<LoginPage />);

      fireEvent.change(screen.getByLabelText("邮箱地址"), {
        target: { value: "customer@example.com" },
      });
      fireEvent.change(screen.getByLabelText("密码"), {
        target: { value: "Test-Password-Aa1!" },
      });
      fireEvent.click(screen.getByRole("button", { name: "登录" }));

      await waitFor(() => {
        expect(signInWithPasswordMock).toHaveBeenCalledWith({
          email: "customer@example.com",
          password: "Test-Password-Aa1!",
        });
        expect(locationAssign).toHaveBeenCalledWith(
          "/workspace/customer/demands/new?type=digital_employee",
        );
      });
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it("redirects to the homepage after direct password login", async () => {
    const locationAssign = vi.fn();
    const originalLocation = window.location;
    window.history.replaceState({}, "", "/login");
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign: locationAssign, search: window.location.search },
    });
    signInWithPasswordMock.mockResolvedValue({ error: null });

    try {
      render(<LoginPage />);

      fireEvent.change(screen.getByLabelText("邮箱地址"), {
        target: { value: "customer@example.com" },
      });
      fireEvent.change(screen.getByLabelText("密码"), {
        target: { value: "Test-Password-Aa1!" },
      });
      fireEvent.click(screen.getByRole("button", { name: "登录" }));

      await waitFor(() => {
        expect(locationAssign).toHaveBeenCalledWith("/");
      });
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it("offers only email password recovery and no phone or SMS entry", () => {
    render(<LoginPage />);

    expect(screen.getByRole("link", { name: "忘记密码？" })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
    expect(screen.queryByRole("textbox", { name: /手机|手机号/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /手机|短信|验证码/ })).toBeNull();
  });

  it("shows the registered message and prefills email from the signup redirect", () => {
    window.history.replaceState(
      {},
      "",
      "/login?email=new-user%40example.com&registered=1",
    );

    render(<LoginPage />);

    expect(screen.getByLabelText("邮箱地址")).toHaveValue("new-user@example.com");
    expect(
      screen.getByText("注册成功。请前往邮箱完成验证后再登录。"),
    ).toBeInTheDocument();
  });
});
