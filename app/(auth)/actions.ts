"use server";

import { cookies, headers } from "next/headers";

import {
  createExpiredSessionCookie,
  createSessionCookie,
  hashToken,
} from "@/lib/auth/domestic";
import { requireRequestActor } from "@/lib/auth/actor";
import { getDomesticAuthRepository } from "@/lib/auth/repository";
import {
  changePasswordForAuthenticatedIdentity,
  loginEmailAccount,
  registerEmailAccount,
  requestPasswordReset,
  resendVerificationEmail,
  resetPasswordWithToken,
  verifyEmailToken,
} from "@/lib/auth/service";

export type AuthActionState = {
  message: string;
  ok: boolean;
  redirectTo?: string;
};

export async function registerWithEmailAction(input: {
  email: string;
  password: string;
}) {
  try {
    const result = await registerEmailAccount({
      email: input.email,
      origin: await getRequestOrigin(),
      password: input.password,
    });
    const params = new URLSearchParams({
      email: result.email,
      registered: "1",
    });

    return {
      message: "注册成功，请先完成邮箱验证。",
      ok: true,
      redirectTo: `/login?${params.toString()}`,
    } satisfies AuthActionState;
  } catch (error) {
    return toAuthActionState(error);
  }
}

export async function loginWithEmailAction(input: {
  email: string;
  next?: string | null;
  password: string;
}) {
  try {
    const result = await loginEmailAccount({
      email: input.email,
      password: input.password,
    });
    const cookie = createSessionCookie(result.rawSessionToken);
    const cookieStore = await cookies();
    cookieStore.set(cookie.name, cookie.value, cookie.options);

    return {
      message: "登录成功。",
      ok: true,
      redirectTo: getSafeNextPath(input.next),
    } satisfies AuthActionState;
  } catch (error) {
    return toAuthActionState(error);
  }
}

export async function resendVerificationEmailAction(input: { email: string }) {
  try {
    await resendVerificationEmail({
      email: input.email,
      origin: await getRequestOrigin(),
    });

    return {
      message: "验证邮件已重新发送。请检查收件箱、垃圾邮件或邮件拦截记录。",
      ok: true,
    } satisfies AuthActionState;
  } catch (error) {
    return toAuthActionState(error);
  }
}

export async function requestPasswordResetAction(input: { email: string }) {
  try {
    await requestPasswordReset({
      email: input.email,
      origin: await getRequestOrigin(),
    });

    return {
      message: "如果该邮箱已注册，重置邮件将发送到绑定邮箱。",
      ok: true,
    } satisfies AuthActionState;
  } catch (error) {
    return toAuthActionState(error);
  }
}

export async function resetPasswordAction(input: {
  confirm: string;
  password: string;
  token: string;
}) {
  if (input.password !== input.confirm) {
    return {
      message: "两次输入的密码不一致。",
      ok: false,
    } satisfies AuthActionState;
  }

  try {
    await resetPasswordWithToken({
      password: input.password,
      token: input.token,
    });

    return {
      message: "密码已更新，请使用新密码登录。",
      ok: true,
      redirectTo: "/login?reset=success",
    } satisfies AuthActionState;
  } catch (error) {
    return toAuthActionState(error);
  }
}

export async function changePasswordAction(input: {
  confirm: string;
  currentPassword: string;
  newPassword: string;
}) {
  if (input.newPassword !== input.confirm) {
    return {
      message: "两次输入的新密码不一致。",
      ok: false,
    } satisfies AuthActionState;
  }

  try {
    const actor = await requireRequestActor();
    await changePasswordForAuthenticatedIdentity({
      currentPassword: input.currentPassword,
      identityId: actor.id,
      newPassword: input.newPassword,
    });

    const cookie = createExpiredSessionCookie();
    const cookieStore = await cookies();
    cookieStore.set(cookie.name, cookie.value, cookie.options);

    return {
      message: "密码已更新，请使用新密码重新登录。",
      ok: true,
      redirectTo: "/login?password=changed",
    } satisfies AuthActionState;
  } catch (error) {
    return toAuthActionState(error);
  }
}

export async function verifyEmailAction(token: string) {
  try {
    await verifyEmailToken(token);

    return {
      message: "邮箱验证成功，请登录。",
      ok: true,
      redirectTo: "/login?verified=1",
    } satisfies AuthActionState;
  } catch (error) {
    return toAuthActionState(error);
  }
}

export async function signOutDomesticAction() {
  const cookie = createExpiredSessionCookie();
  const cookieStore = await cookies();
  const rawSessionToken = cookieStore.get("msh_session")?.value;

  if (rawSessionToken) {
    try {
      await getDomesticAuthRepository().revokeSession(hashToken(rawSessionToken));
    } catch {
      // Clearing the browser cookie must still succeed during repository outages.
    }
  }

  cookieStore.set(cookie.name, cookie.value, cookie.options);

  return {
    message: "已退出登录。",
    ok: true,
    redirectTo: "/login",
  } satisfies AuthActionState;
}

function getSafeNextPath(next?: string | null) {
  return next?.startsWith("/") && !next.startsWith("//") ? next : "/";
}

async function getRequestOrigin() {
  const headerStore = await headers();
  const host = headerStore.get("x-forwarded-host") ?? headerStore.get("host");
  const protocol = headerStore.get("x-forwarded-proto") ?? "https";

  if (!host) {
    return process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.mshcode.com";
  }

  return `${protocol}://${host}`;
}

function toAuthActionState(error: unknown): AuthActionState {
  const message = error instanceof Error ? error.message : "auth_failed";

  if (message === "email_already_registered") {
    return { message: "该邮箱已注册，请直接登录或找回密码。", ok: false };
  }

  if (message === "email_not_verified") {
    return { message: "邮箱尚未验证，请先点击验证邮件。", ok: false };
  }

  if (message === "invalid_credentials") {
    return { message: "邮箱或密码不正确，请重试。", ok: false };
  }

  if (message === "current_password_invalid") {
    return { message: "当前密码不正确，请重试。", ok: false };
  }

  if (message === "new_password_matches_current") {
    return { message: "新密码不能与当前密码相同。", ok: false };
  }

  if (message === "account_disabled") {
    return { message: "账号已停用，请联系平台处理。", ok: false };
  }

  if (message === "password_too_short") {
    return { message: "密码至少 8 位。", ok: false };
  }

  if (message === "token_invalid_or_expired") {
    return { message: "链接已失效，请重新发起操作。", ok: false };
  }

  if (message === "email_required") {
    return { message: "请输入有效的邮箱地址。", ok: false };
  }

  return {
    message: "认证服务暂时不可用，请稍后重试。",
    ok: false,
  };
}
