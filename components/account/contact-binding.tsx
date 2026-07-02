"use client";

import { FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/auth/client";

export function ContactBinding({
  email,
}: {
  email?: string;
}) {
  const [emailValue, setEmailValue] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  async function bindEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");

    const value = emailValue.trim();
    const redirectTo = `${window.location.origin}/auth/callback?next=/workspace/settings`;
    const { error } = await createClient().auth.updateUser(
      { email: value },
      { emailRedirectTo: redirectTo },
    );
    setPending(false);

    setMessage(
      error ? error.message : "确认链接已发送，请前往新邮箱完成绑定。",
    );
  }

  return (
    <section className="contact-binding">
      <div>
        <p className="application-label">登录邮箱</p>
        {email ? (
          <>
            <strong>{email}</strong>
            <p className="auth-message">
              忘记密码时将通过此绑定邮箱接收重置邮件。
            </p>
          </>
        ) : (
          <form className="auth-form compact-form" onSubmit={bindEmail}>
            <label htmlFor="binding-email">绑定邮箱</label>
            <input
              id="binding-email"
              onChange={(event) => setEmailValue(event.target.value)}
              required
              type="email"
              value={emailValue}
            />
            <Button disabled={pending} type="submit" variant="secondary">
              发送邮箱确认链接
            </Button>
          </form>
        )}
      </div>

      {message ? <p className="auth-message">{message}</p> : null}
    </section>
  );
}
