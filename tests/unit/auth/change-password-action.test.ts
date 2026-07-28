import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  changePasswordForAuthenticatedIdentity: vi.fn(),
  cookieStore: { set: vi.fn() },
  cookies: vi.fn(),
  createExpiredSessionCookie: vi.fn(),
  createSessionCookie: vi.fn(),
  getDomesticAuthRepository: vi.fn(),
  hashToken: vi.fn(),
  headers: vi.fn(),
  requireRequestActor: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: mocks.cookies,
  headers: mocks.headers,
}));

vi.mock("@/lib/auth/actor", () => ({
  requireRequestActor: mocks.requireRequestActor,
}));

vi.mock("@/lib/auth/domestic", () => ({
  createExpiredSessionCookie: mocks.createExpiredSessionCookie,
  createSessionCookie: mocks.createSessionCookie,
  hashToken: mocks.hashToken,
}));

vi.mock("@/lib/auth/repository", () => ({
  getDomesticAuthRepository: mocks.getDomesticAuthRepository,
}));

vi.mock("@/lib/auth/service", () => ({
  changePasswordForAuthenticatedIdentity: mocks.changePasswordForAuthenticatedIdentity,
  loginEmailAccount: vi.fn(),
  registerEmailAccount: vi.fn(),
  requestPasswordReset: vi.fn(),
  resendVerificationEmail: vi.fn(),
  resetPasswordWithToken: vi.fn(),
  verifyEmailToken: vi.fn(),
}));

describe("changePasswordAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.changePasswordForAuthenticatedIdentity.mockReset();
    mocks.cookieStore.set.mockReset();
    mocks.cookies.mockReset();
    mocks.createExpiredSessionCookie.mockReset();
    mocks.requireRequestActor.mockReset();
    mocks.cookies.mockResolvedValue(mocks.cookieStore);
    mocks.createExpiredSessionCookie.mockReturnValue({
      name: "msh_session",
      options: { maxAge: 0 },
      value: "",
    });
    mocks.requireRequestActor.mockResolvedValue({ id: "user-1" });
  });

  it("rejects mismatched confirmation before loading the actor", async () => {
    const { changePasswordAction } = await import("@/app/(auth)/actions");

    await expect(
      changePasswordAction({
        confirm: "Different-Password-Aa1!",
        currentPassword: "Current-Password-Aa1!",
        newPassword: "New-Password-Aa1!",
      }),
    ).resolves.toEqual({ message: "两次输入的新密码不一致。", ok: false });

    expect(mocks.requireRequestActor).not.toHaveBeenCalled();
    expect(mocks.changePasswordForAuthenticatedIdentity).not.toHaveBeenCalled();
    expect(mocks.cookieStore.set).not.toHaveBeenCalled();
  });

  it("changes the actor password then expires the browser session cookie", async () => {
    const { changePasswordAction } = await import("@/app/(auth)/actions");

    await expect(
      changePasswordAction({
        confirm: "New-Password-Aa1!",
        currentPassword: "Current-Password-Aa1!",
        newPassword: "New-Password-Aa1!",
      }),
    ).resolves.toEqual({
      message: "密码已更新，请使用新密码重新登录。",
      ok: true,
      redirectTo: "/login?password=changed",
    });

    expect(mocks.changePasswordForAuthenticatedIdentity).toHaveBeenCalledWith({
      currentPassword: "Current-Password-Aa1!",
      identityId: "user-1",
      newPassword: "New-Password-Aa1!",
    });
    expect(mocks.cookieStore.set).toHaveBeenCalledWith(
      "msh_session",
      "",
      { maxAge: 0 },
    );
  });

  it("maps current-password errors without expiring the session cookie", async () => {
    mocks.changePasswordForAuthenticatedIdentity.mockRejectedValue(
      new Error("current_password_invalid"),
    );
    const { changePasswordAction } = await import("@/app/(auth)/actions");

    await expect(
      changePasswordAction({
        confirm: "New-Password-Aa1!",
        currentPassword: "Wrong-Password-Aa1!",
        newPassword: "New-Password-Aa1!",
      }),
    ).resolves.toEqual({ message: "当前密码不正确，请重试。", ok: false });

    expect(mocks.cookieStore.set).not.toHaveBeenCalled();
  });
});
