import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import LoginPage from "@/app/(auth)/login/page";

const actionMocks = vi.hoisted(() => ({
  loginWithEmailAction: vi.fn(),
  resendVerificationEmailAction: vi.fn(),
}));

vi.mock("@/app/(auth)/actions", () => ({
  loginWithEmailAction: actionMocks.loginWithEmailAction,
  resendVerificationEmailAction: actionMocks.resendVerificationEmailAction,
}));

describe("LoginPage", () => {
  afterEach(() => {
    cleanup();
    actionMocks.loginWithEmailAction.mockReset();
    actionMocks.resendVerificationEmailAction.mockReset();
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
    actionMocks.loginWithEmailAction.mockResolvedValue({
      message: "登录成功。",
      ok: true,
      redirectTo: "/workspace/customer/demands/new?type=digital_employee",
    });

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
        expect(actionMocks.loginWithEmailAction).toHaveBeenCalledWith({
          email: "customer@example.com",
          next: "/workspace/customer/demands/new?type=digital_employee",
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
    actionMocks.loginWithEmailAction.mockResolvedValue({
      message: "登录成功。",
      ok: true,
      redirectTo: "/",
    });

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
      screen.getByText(
        "注册成功，但还需要完成邮箱验证。请检查收件箱、垃圾邮件，或点击下方重新发送验证邮件。",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "重新发送验证邮件" }),
    ).toBeInTheDocument();
  });

  it("resends signup verification email from the registered login state", async () => {
    window.history.replaceState(
      {},
      "",
      "/login?email=new-user%40example.com&registered=1",
    );
    actionMocks.resendVerificationEmailAction.mockResolvedValue({
      message: "验证邮件已重新发送。请检查收件箱、垃圾邮件或邮件拦截记录。",
      ok: true,
    });

    render(<LoginPage />);

    fireEvent.click(screen.getByRole("button", { name: "重新发送验证邮件" }));

    await waitFor(() => {
      expect(actionMocks.resendVerificationEmailAction).toHaveBeenCalledWith({
        email: "new-user@example.com",
      });
      expect(
        screen.getByText(
          "验证邮件已重新发送。请检查收件箱、垃圾邮件或邮件拦截记录。",
        ),
      ).toBeInTheDocument();
    });
  });
});
