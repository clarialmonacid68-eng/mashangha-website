"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

import { resetPasswordAction } from "../actions";

function getInitialToken() {
  if (typeof window === "undefined") {
    return "";
  }

  return new URLSearchParams(window.location.search).get("token") ?? "";
}

export default function ResetPasswordPage() {
  const [token] = useState(getInitialToken);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    if (password.length < 8) {
      setMessage("密码至少 8 位。");
      return;
    }

    if (password !== confirm) {
      setMessage("两次输入的密码不一致。");
      return;
    }

    setPending(true);
    const result = await resetPasswordAction({
      confirm,
      password,
      token,
    });
    setPending(false);

    if (!result.ok) {
      setMessage(result.message);
      return;
    }

    window.location.assign(result.redirectTo ?? "/login?reset=success");
  }

  return (
    <main className="auth-page">
      <Card className="auth-card">
        <Link className="brand auth-brand" href="/">
          <span className="brand-mark">码</span>
          <span>码上好</span>
        </Link>
        <p className="eyebrow">重置密码</p>
        <h1>设置新的邮箱账号密码</h1>
        <p className="auth-intro">
          请通过邮箱重置链接进入本页，然后设置新的登录密码。
        </p>

        {!token ? (
          <p className="auth-message">重置链接缺少 token，请重新发起找回密码。</p>
        ) : null}

        <form className="auth-form" onSubmit={handleSubmit}>
          <label htmlFor="reset-password">新密码</label>
          <input
            autoComplete="new-password"
            id="reset-password"
            minLength={8}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="至少 8 位"
            required
            type="password"
            value={password}
          />
          <label htmlFor="reset-confirm">确认新密码</label>
          <input
            autoComplete="new-password"
            id="reset-confirm"
            minLength={8}
            onChange={(event) => setConfirm(event.target.value)}
            placeholder="再次输入新密码"
            required
            type="password"
            value={confirm}
          />
          <Button disabled={pending || !token} type="submit">
            {pending ? "正在更新..." : "更新密码"}
          </Button>
        </form>

        {message ? <p className="auth-message">{message}</p> : null}
      </Card>
    </main>
  );
}
