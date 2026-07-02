"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { createClient } from "@/lib/auth/client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");

    const redirectTo = `${window.location.origin}/auth/callback?next=/reset-password`;
    const { error } = await createClient().auth.resetPasswordForEmail(
      email.trim(),
      { redirectTo },
    );
    setPending(false);

    setMessage(
      error ? error.message : "重置邮件已发送，请前往绑定邮箱继续。",
    );
  }

  return (
    <main className="auth-page">
      <Card className="auth-card">
        <Link className="brand auth-brand" href="/">
          <span className="brand-mark">码</span>
          <span>码上好</span>
        </Link>
        <p className="eyebrow">找回密码</p>
        <h1>通过绑定邮箱重置密码</h1>
        <p className="auth-intro">
          输入你的平台邮箱账号。系统会向绑定邮箱发送重置链接。
        </p>

        <form className="auth-form" onSubmit={handleSubmit}>
          <label htmlFor="forgot-email">邮箱地址</label>
          <input
            autoComplete="email"
            id="forgot-email"
            inputMode="email"
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
            type="email"
            value={email}
          />
          <Button disabled={pending} type="submit">
            {pending ? "正在发送..." : "发送重置邮件"}
          </Button>
        </form>

        {message ? <p className="auth-message">{message}</p> : null}

        <p className="auth-terms">
          想起密码了？<Link href="/login">返回登录</Link>
        </p>
      </Card>
    </main>
  );
}
