"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

import { changePasswordAction } from "@/app/(auth)/actions";
import { Button } from "@/components/ui/button";

export function ChangePasswordForm() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const currentPasswordRef = useRef<HTMLInputElement>(null);

  const resetForm = useCallback(() => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirm("");
    setMessage("");
  }, []);

  const closeDialog = useCallback(() => {
    if (pending) {
      return;
    }

    setOpen(false);
    resetForm();
    window.requestAnimationFrame(() => {
      document.getElementById("change-password-trigger")?.focus();
    });
  }, [pending, resetForm]);

  useEffect(() => {
    if (!open) {
      return;
    }

    currentPasswordRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeDialog();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closeDialog, open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    if (newPassword.length < 8) {
      setMessage("密码至少 8 位。");
      return;
    }

    if (newPassword !== confirm) {
      setMessage("两次输入的新密码不一致。");
      return;
    }

    setPending(true);
    const result = await changePasswordAction({
      confirm,
      currentPassword,
      newPassword,
    });
    setPending(false);

    if (!result.ok) {
      setMessage(result.message);
      return;
    }

    window.location.assign(result.redirectTo ?? "/login?password=changed");
  }

  return (
    <>
      <Button id="change-password-trigger" onClick={() => setOpen(true)} type="button">
        修改登录密码
      </Button>
      {open ? (
        <div className="password-dialog-backdrop" onMouseDown={closeDialog}>
          <section
            aria-labelledby="password-dialog-title"
            aria-modal="true"
            className="password-dialog"
            onMouseDown={(event) => event.stopPropagation()}
            role="dialog"
          >
            <button
              aria-label="关闭修改密码"
              className="password-dialog-close"
              disabled={pending}
              onClick={closeDialog}
              type="button"
            >
              ×
            </button>
            <p className="application-label">登录安全</p>
            <h2 id="password-dialog-title">修改登录密码</h2>
            <p className="auth-message">
              修改后将退出所有设备，并需要使用新密码重新登录。
            </p>
            <form className="auth-form" onSubmit={handleSubmit}>
              <label htmlFor="change-current-password">当前密码</label>
              <input
                autoComplete="current-password"
                id="change-current-password"
                onChange={(event) => setCurrentPassword(event.target.value)}
                ref={currentPasswordRef}
                required
                type="password"
                value={currentPassword}
              />
              <label htmlFor="change-new-password">新密码</label>
              <input
                autoComplete="new-password"
                id="change-new-password"
                minLength={8}
                onChange={(event) => setNewPassword(event.target.value)}
                placeholder="至少 8 位"
                required
                type="password"
                value={newPassword}
              />
              <label htmlFor="change-confirm-password">确认新密码</label>
              <input
                autoComplete="new-password"
                id="change-confirm-password"
                minLength={8}
                onChange={(event) => setConfirm(event.target.value)}
                placeholder="再次输入新密码"
                required
                type="password"
                value={confirm}
              />
              <Button disabled={pending} type="submit">
                {pending ? "正在更新..." : "更新登录密码"}
              </Button>
              {message ? <p className="auth-message">{message}</p> : null}
            </form>
          </section>
        </div>
      ) : null}
    </>
  );
}
