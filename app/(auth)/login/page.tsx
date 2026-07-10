"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

import {
  loginWithEmailAction,
  resendVerificationEmailAction,
} from "../actions";

function getInitialEmail() {
  if (typeof window === "undefined") {
    return "";
  }

  return new URLSearchParams(window.location.search).get("email") ?? "";
}

function getInitialMessage() {
  if (typeof window === "undefined") {
    return "";
  }

  const params = new URLSearchParams(window.location.search);

  if (params.get("registered") === "1") {
    return "注册成功，但还需要完成邮箱验证。请检查收件箱、垃圾邮件，或点击下方重新发送验证邮件。";
  }

  if (params.get("reset") === "success") {
    return "密码已更新，请使用新密码登录。";
  }

  if (params.get("verified") === "1") {
    return "邮箱验证成功，请使用邮箱和密码登录。";
  }

  return "";
}

function isRegisteredRedirect() {
  if (typeof window === "undefined") {
    return false;
  }

  return new URLSearchParams(window.location.search).get("registered") === "1";
}

export default function LoginPage() {
  const [email, setEmail] = useState(getInitialEmail);
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState(getInitialMessage);
  const [showResendVerification, setShowResendVerification] = useState(
    isRegisteredRedirect,
  );
  const [pending, setPending] = useState(false);
  const [resendPending, setResendPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");

    const result = await loginWithEmailAction({
      email: email.trim(),
      next: new URLSearchParams(window.location.search).get("next"),
      password,
    });

    setPending(false);

    if (!result.ok) {
      setMessage(result.message);
      return;
    }

    window.location.assign(result.redirectTo ?? "/");
  }

  async function resendVerificationEmail() {
    const targetEmail = email.trim();

    if (!targetEmail) {
      setMessage("请先填写需要验证的邮箱地址。");
      return;
    }

    setResendPending(true);

    const result = await resendVerificationEmailAction({
      email: targetEmail,
    });

    setResendPending(false);
    setMessage(result.message);
    setShowResendVerification(true);
  }

  return (
    <main className="auth-page">
      <Card className="auth-card">
        <Link className="brand auth-brand" href="/">
          <span className="brand-mark">码</span>
          <span>码上好</span>
        </Link>
        <p className="eyebrow">邮箱账号登录</p>
        <h1>使用邮箱账号进入工作台</h1>
        <p className="auth-intro">
          平台仅支持邮箱账号和密码登录，不采集手机号或短信验证码。
        </p>

        <form className="auth-form" onSubmit={handleSubmit}>
          <label htmlFor="login-email">邮箱地址</label>
          <input
            autoComplete="email"
            id="login-email"
            inputMode="email"
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
            type="email"
            value={email}
          />
          <label htmlFor="login-password">密码</label>
          <input
            autoComplete="current-password"
            id="login-password"
            minLength={6}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="请输入密码"
            required
            type="password"
            value={password}
          />
          <Button disabled={pending} type="submit">
            {pending ? "正在登录..." : "登录"}
          </Button>
        </form>

        {message ? <p className="auth-message">{message}</p> : null}

        {showResendVerification ? (
          <Button
            className="auth-secondary-action"
            disabled={resendPending}
            onClick={resendVerificationEmail}
            type="button"
            variant="ghost"
          >
            {resendPending ? "正在重发..." : "重新发送验证邮件"}
          </Button>
        ) : null}

        <p className="auth-terms">
          <Link href="/forgot-password">忘记密码？</Link>
        </p>

        <p className="auth-terms">
          还没有账号？<Link href="/register">注册新账号</Link>
        </p>
        <p className="auth-terms">继续即表示你同意平台服务规则与隐私政策。</p>
      </Card>
    </main>
  );
}
